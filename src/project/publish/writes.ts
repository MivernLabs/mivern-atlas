import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  type planStateIgnore,
  type StagedFile,
  readBytes,
  readStateBytes,
  stageFile,
  serializedText,
  toLf,
} from '../../files/index.ts'
import { type Selection } from '../../manifest/index.ts'
import {
  ensureIgnoredPackCache,
  type planCachedPackRemoval,
  writeCachedPack,
} from '../../lock/index.ts'
import {
  type ProjectContext,
  destination as projectDestination,
  label,
} from '../context.ts'
import { type ManifestLocation } from '../manifest-file.ts'
import { type LegacyGuidance } from '../legacy-guidance.ts'
import { type planInitAttributes } from '../init-attributes.ts'
import { type FileWrite } from '../write-plan.ts'
import { type ScopeReceipts } from '../scopes/index.ts'
import { raceMessage, refusedFolder, rolledBack } from './failure.ts'
import { validatePublishState } from './state.ts'
import {
  type Stage,
  type Step,
  nextReceipts,
  stageGuidance,
} from './guidance.ts'

// Publishes a plan as one unit. Atlas stages every file before it changes
// any of them, so a folder that refuses writes changes nothing. When a later
// step fails, Atlas puts back what the earlier steps replaced, with their
// identities, so scope records still match them. A crash can still leave
// some files published, and a rerun of sync then writes the files that the
// manifest and lock name, as it did before staging. A crash before the
// scope records publish leaves the published scope files without records,
// so a later scope removal keeps them. A crash before the ignore file
// publishes can leave .atlas-write-* folders inside .atlas that Git does
// not ignore until the next successful sync.
export function publishWrites(
  context: ProjectContext,
  options: {
    location: ManifestLocation
    stateIgnore: ReturnType<typeof planStateIgnore>
    attributes?: ReturnType<typeof planInitAttributes>
    writes: FileWrite[]
    receipts: ScopeReceipts
    receiptsPath?: string
    removeFolder?: string
    legacy: LegacyGuidance | undefined
    sourced: Selection[]
    manifestPath: string
    lockPath: string
    removeCached: ReturnType<typeof planCachedPackRemoval>
    manifestChanged: boolean | undefined
    serialized: string
    lockChanged: boolean
    nextLock: string
    skillLock?: { path: string; text: string }
    beforeRename?: (path: string) => void
  },
): void {
  const {
    location,
    stateIgnore,
    attributes,
    writes,
    receipts,
    receiptsPath,
    removeFolder,
    legacy,
    sourced,
    manifestPath,
    lockPath,
    removeCached,
    manifestChanged,
    serialized,
    lockChanged,
    nextLock,
    skillLock,
    beforeRename,
  } = options

  validatePublishState(context)
  const staged: StagedFile[] = []
  let failed = false

  const stage: Stage = (destination, change, previous) => {
    try {
      const file = stageFile(destination, change, previous)
      staged.push(file)

      return file
    } catch (error) {
      throw refusedFolder(context, destination, error) ?? error
    }
  }

  // Stages an Atlas state file, which every publish checks like any state
  // write. path is the file as the plan names it.
  const stateFile = (path: string, value: string) => {
    const destination = projectDestination(context, path)
    const current = readStateBytes(destination)
    const file = stage(destination, 'replace', current)

    const write = (text: string) =>
      file.write(serializedText(toLf(text), current?.toString('utf8')))

    write(value)

    return {
      staged: file,
      write,
      file: label(context, path),
      beforePublish: () => validatePublishState(context),
    }
  }

  try {
    const guidance = stageGuidance(context, {
      writes,
      receipts,
      removeFolder,
      beforeRename,
      stage,
    })

    // The records name the identities the files get from their renames,
    // so Atlas writes them before it publishes anything.
    const planned = nextReceipts(receipts, {
      steps: guidance,
      removeFolder,
      identityOf: ({ identity }) => identity,
    })

    const receiptsStep =
      planned === undefined || receiptsPath === undefined
        ? undefined
        : stateFile(receiptsPath, serializeReceipts(planned))

    let legacyStep: Step | undefined

    if (legacy) {
      const { path, current } = legacy

      const checkLegacy = () => {
        if (!readBytes(projectDestination(context, path))?.equals(current))
          throw new Error(raceMessage(label(context, path)))
      }

      checkLegacy()

      legacyStep = {
        staged: stage(projectDestination(context, path), 'remove', undefined),
        file: label(context, path),
        beforePublish: checkLegacy,
      }
    }

    const manifestStep = manifestChanged
      ? stateFile(location.path, serialized)
      : undefined

    const lockStep = lockChanged
      ? stateFile(context.lockfile, nextLock)
      : undefined

    const skillLockStep = skillLock && stateFile(skillLock.path, skillLock.text)

    let ignoreStep: Step | undefined

    if (stateIgnore) {
      const { path, current, next, beforePublish } = stateIgnore
      beforePublish()
      const file = stage(path, 'replace', current)
      file.write(next)

      ignoreStep = { staged: file, file: label(context, path), beforePublish }
    }

    let attributesStep: Step | undefined

    if (attributes) {
      const { path, destination, file, current, value } = attributes

      const beforePublish = () => {
        const latest = readStateBytes(path, file)

        if (
          projectDestination(context, path) !== destination ||
          (current === undefined
            ? latest !== undefined
            : !latest?.equals(current))
        )
          throw new Error(raceMessage(file))
      }

      beforePublish()
      const staged = stage(destination, 'replace', current)
      staged.write(value)
      attributesStep = { staged, file, beforePublish }
    }

    if (sourced.length > 0) {
      const ignore = join(context.cache, '.gitignore')

      try {
        ensureIgnoredPackCache(context.cache)

        for (const selection of sourced)
          writeCachedPack(
            context.cache,
            selection.lock,
            selection.pack.markdown,
          )
      } catch (error) {
        throw refusedFolder(context, ignore, error) ?? error
      }
    }

    validatePublishState(context)

    if (
      projectDestination(context, location.path) !== manifestPath ||
      projectDestination(context, context.lockfile) !== lockPath
    ) {
      throw new Error(
        'Atlas state paths changed during sync. Rerun the command.',
      )
    }

    const published: StagedFile[] = []
    let publishing = ''

    const publish = ({ staged, file, beforePublish }: Step) => {
      publishing = file
      published.push(staged)

      if (!staged.publish(beforePublish)) throw new Error(raceMessage(file))
    }

    try {
      for (const step of guidance) publish(step)

      if (receiptsStep) {
        publishing = receiptsStep.file

        // A Claude bridge on a disk without hard links gets a new file, so
        // its record takes the identity that publish found.
        const actual = nextReceipts(receipts, {
          steps: guidance,
          removeFolder,
          identityOf: ({ published }) => published,
        })

        if (actual !== undefined && !isDeepStrictEqual(actual, planned))
          receiptsStep.write(serializeReceipts(actual))

        publish(receiptsStep)
      }

      if (legacyStep) publish(legacyStep)
      if (manifestStep) publish(manifestStep)
      if (lockStep) publish(lockStep)
      if (skillLockStep) publish(skillLockStep)
      if (ignoreStep) publish(ignoreStep)
      if (attributesStep) publish(attributesStep)

      // The retired pack's cache file goes last, so a failure before it
      // leaves the file that the old lock pins.
      publishing = label(context, context.cache)
      removeCached?.()
    } catch (error) {
      throw rolledBack({ error, publishing, published })
    }
  } catch (error) {
    failed = true

    throw error
  } finally {
    discard(staged, failed)
  }
}

function serializeReceipts(receipts: ScopeReceipts): string {
  return JSON.stringify(receipts, null, 2) + '\n'
}

// Removes every temporary folder, also after a failure. A folder that Atlas
// cannot clean up reports itself only when nothing else failed first.
function discard(staged: StagedFile[], failed: boolean) {
  let failure: unknown

  for (const file of staged) {
    try {
      file.discard()
    } catch (error) {
      failure ??= error
    }
  }

  if (failure !== undefined && !failed) throw failure
}
