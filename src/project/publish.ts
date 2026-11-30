import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import {
  type planStateIgnore,
  type StagedChange,
  type StagedFile,
  readBytes,
  fileIdentity,
  stageFile,
  stat,
} from '../files/index.ts'
import { type Selection } from '../manifest/index.ts'
import { type planCachedPackRemoval, writeCachedPack } from '../lock/index.ts'
import { sectionInsertion } from '../guidance/index.ts'
import {
  type ProjectContext,
  destination as projectDestination,
  label,
} from './context.ts'
import { type ManifestLocation } from './manifest-file.ts'
import { type LegacyGuidance } from './legacy-guidance.ts'
import { validateState } from './write-lock.ts'
import { type FileWrite } from './write-plan.ts'
import { type ScopeReceipts } from './scopes/index.ts'
import {
  checkGuidance,
  raceMessage,
  refusedWrite,
  rolledBack,
} from './publish-failure.ts'

// A staged file and the check that runs right before Atlas publishes it.
type Step = { staged: StagedFile; beforePublish: () => void }

// Publishes a plan as one unit. Atlas stages every file before it changes
// any of them, so a folder that refuses writes changes nothing. When a later
// step fails, Atlas puts back what the earlier steps replaced. A crash can
// still leave some files published, and a rerun of sync then writes the
// files that the manifest and lock name, as it did before staging.
export function publishWrites(
  context: ProjectContext,
  options: {
    location: ManifestLocation
    stateIgnore: ReturnType<typeof planStateIgnore>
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
    beforeRename?: (path: string) => void
  },
): void {
  const {
    location,
    stateIgnore,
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
    beforeRename,
  } = options

  validateState(context)
  stateIgnore?.()
  const staged: StagedFile[] = []
  let failed = false

  const stage = (
    destination: string,
    change: StagedChange,
    previous: Uint8Array | undefined,
  ) => {
    try {
      const file = stageFile(destination, change, previous)
      staged.push(file)

      return file
    } catch (error) {
      throw refusedWrite(context, destination, error) ?? error
    }
  }

  try {
    const nextReceipts: ScopeReceipts = { ...receipts }
    let receiptsChanged = false
    const guidance: (Step & { record?: () => void })[] = []

    for (const write of writes) {
      const { path, destination, file, current, value, folder, bridge } = write
      const checkCurrent = () => checkGuidance(context, write)

      checkCurrent()
      const prior = receipts[file]

      const identity =
        folder === undefined ? undefined : fileIdentity(destination)

      if (
        write.removeIdentity !== undefined &&
        write.removeIdentity !== identity
      )
        throw new Error(raceMessage(file))

      const recorded = prior && prior.identity === identity ? prior : undefined

      const change: StagedChange =
        value === undefined ? 'remove' : bridge ? 'create' : 'replace'

      const staged = stage(destination, change, current)

      if (value !== undefined) staged.write(value)

      const scoped =
        folder !== undefined && folder !== removeFolder && value !== undefined

      const insertion =
        scoped && !bridge
          ? sectionInsertion(current, Buffer.from(value), file, folder)
          : undefined

      const receipted =
        scoped &&
        (recorded !== undefined || insertion !== undefined || bridge === true)

      if (receipted) receiptsChanged = true

      guidance.push({
        staged,
        beforePublish: () => {
          beforeRename?.(path)
          validateState(context)
          checkCurrent()

          if (folder !== undefined && fileIdentity(destination) !== identity)
            throw new Error(raceMessage(file))
        },
        record: receipted
          ? () => {
              const published = fileIdentity(destination)

              if (published === undefined) throw new Error(raceMessage(file))

              nextReceipts[file] = {
                identity: published,
                created: insertion
                  ? current === undefined
                  : (recorded?.created ?? current === undefined),
                insertion: insertion ?? recorded?.insertion,
              }
            }
          : undefined,
      })
    }

    if (
      removeFolder !== undefined &&
      ['AGENTS.md', 'CLAUDE.md'].some((file) =>
        Object.hasOwn(receipts, `${removeFolder}/${file}`),
      )
    ) {
      delete nextReceipts[`${removeFolder}/AGENTS.md`]
      delete nextReceipts[`${removeFolder}/CLAUDE.md`]
      receiptsChanged = true
    }

    const receiptsDestination =
      receiptsChanged && receiptsPath !== undefined
        ? projectDestination(context, receiptsPath)
        : undefined

    const receiptsFile =
      receiptsDestination === undefined
        ? undefined
        : stage(receiptsDestination, 'replace', readBytes(receiptsDestination))

    let legacyStep: Step | undefined

    if (legacy) {
      const { path, current } = legacy
      const legacyDestination = projectDestination(context, path)

      const checkLegacy = () => {
        if (!readBytes(projectDestination(context, path))?.equals(current))
          throw new Error(raceMessage(label(context, path)))
      }

      checkLegacy()

      legacyStep = {
        staged: stage(legacyDestination, 'remove', current),
        beforePublish: checkLegacy,
      }
    }

    const stateFile = (path: string, value: string) => {
      const file = stage(path, 'replace', readBytes(path))
      file.write(value)

      return file
    }

    const manifestFile = manifestChanged
      ? stateFile(manifestPath, serialized)
      : undefined

    const lockFile = lockChanged ? stateFile(lockPath, nextLock) : undefined

    if (sourced.length > 0) {
      mkdirSync(context.cache, { recursive: true, mode: 0o700 })
      const ignore = join(context.cache, '.gitignore')

      if (!stat(ignore)) writeFileSync(ignore, '*\n', { flag: 'wx' })

      for (const selection of sourced)
        writeCachedPack(context.cache, selection.lock, selection.pack.markdown)
    }

    validateState(context)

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

    const publish = ({ staged, beforePublish }: Step) => {
      publishing = staged.destination
      published.push(staged)

      if (!staged.publish(beforePublish))
        throw new Error(raceMessage(label(context, staged.destination)))
    }

    const checkState = () => validateState(context)

    try {
      for (const step of guidance) {
        publish(step)
        step.record?.()
      }

      if (receiptsFile) {
        receiptsFile.write(JSON.stringify(nextReceipts, null, 2) + '\n')
        publish({ staged: receiptsFile, beforePublish: checkState })
      }

      if (legacyStep) publish(legacyStep)
      if (manifestFile)
        publish({ staged: manifestFile, beforePublish: checkState })
      if (lockFile) publish({ staged: lockFile, beforePublish: checkState })
    } catch (error) {
      throw rolledBack(context, { error, publishing, published })
    }

    removeCached?.()
  } catch (error) {
    failed = true

    throw error
  } finally {
    discard(staged, failed)
  }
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
