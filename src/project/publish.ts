import { join } from 'node:path'
import { rmSync, mkdirSync, writeFileSync } from 'node:fs'
import {
  type planStateIgnore,
  readBytes,
  fileIdentity,
  createFile,
  replaceFile,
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
import { scopeDirectory } from './scopes.ts'
import { type ScopeReceipts } from './scope-receipts.ts'
import { hostDestination, claudeFiles } from './host-targets.ts'

function raceMessage(file: string, written: string[]) {
  return `${file} changed during sync. Rerun the command. Already written: ${written.length ? written.join(', ') : 'none'}.`
}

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
  const written: string[] = []

  for (const {
    path,
    destination,
    file,
    current,
    value,
    boundary,
    folder,
    bridge,
    removeIdentity,
  } of writes) {
    const checkCurrent = () => {
      let unchanged = false

      try {
        const directory =
          folder === undefined ? undefined : scopeDirectory(context, folder)

        let hasBridge = false

        if (bridge && directory) {
          hostDestination(context, join(directory, '.claude', 'CLAUDE.md'))
          hasBridge = claudeFiles(context, directory).length > 0
        }

        if (
          !hasBridge &&
          hostDestination(context, path, boundary) === destination
        ) {
          const latest = readBytes(destination)

          unchanged =
            current === undefined
              ? latest === undefined
              : latest !== undefined && current.equals(latest)
        }
      } catch (error) {
        throw new Error(raceMessage(file, written), { cause: error })
      }

      if (!unchanged) throw new Error(raceMessage(file, written))
    }

    checkCurrent()
    const prior = receipts[file]

    const identity =
      folder === undefined ? undefined : fileIdentity(destination)

    if (removeIdentity !== undefined && removeIdentity !== identity)
      throw new Error(raceMessage(file, written))

    const recorded = prior && prior.identity === identity ? prior : undefined

    const beforePublish = () => {
      beforeRename?.(path)
      validateState(context)
      checkCurrent()

      if (folder !== undefined && fileIdentity(destination) !== identity)
        throw new Error(raceMessage(file, written))
    }

    if (value === undefined) {
      beforePublish()
      rmSync(destination)
    } else if (bridge) {
      beforePublish()

      if (!createFile(destination, value))
        throw new Error(raceMessage(file, written))
    } else {
      replaceFile(destination, value, beforePublish)
    }

    if (
      folder !== undefined &&
      folder !== removeFolder &&
      value !== undefined
    ) {
      const insertion = bridge
        ? undefined
        : sectionInsertion(current, Buffer.from(value), file, folder)

      if (recorded || insertion || bridge) {
        receipts[file] = {
          identity: fileIdentity(destination)!,
          created: insertion
            ? current === undefined
            : (recorded?.created ?? current === undefined),
          insertion: insertion ?? recorded?.insertion,
        }

        replaceFile(
          projectDestination(context, receiptsPath!),
          JSON.stringify(receipts, null, 2) + '\n',
          () => validateState(context),
        )
      }
    }

    written.push(file)
  }

  if (legacy) {
    const { path, current } = legacy

    if (!readBytes(projectDestination(context, path))?.equals(current)) {
      throw new Error(raceMessage(label(context, path), written))
    }

    rmSync(path)
  }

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
    throw new Error('Atlas state paths changed during sync. Rerun the command.')
  }

  removeCached?.()

  if (manifestChanged)
    replaceFile(manifestPath, serialized, () => validateState(context))
  if (lockChanged) replaceFile(lockPath, nextLock, () => validateState(context))

  if (
    removeFolder !== undefined &&
    ['AGENTS.md', 'CLAUDE.md'].some((file) =>
      Object.hasOwn(receipts, `${removeFolder}/${file}`),
    )
  ) {
    delete receipts[`${removeFolder}/AGENTS.md`]
    delete receipts[`${removeFolder}/CLAUDE.md`]

    replaceFile(
      projectDestination(context, receiptsPath!),
      JSON.stringify(receipts, null, 2) + '\n',
      () => validateState(context),
    )
  }
}
