import { accessSync, constants, rmdirSync } from 'node:fs'
import {
  DestinationExists,
  fileIdentity,
  portablePath,
  renameDirectoryNoReplace,
  retryRename,
} from '../files/index.ts'
import { scopedCommand } from '../output/index.ts'

// Removing an entry requires write and search access to its parent folder.
export function checkStagingRemoval(
  folder: string,
  flags: string | undefined,
  entry = folder,
): void {
  try {
    accessSync(folder, constants.W_OK | constants.X_OK)
  } catch (error) {
    throw stagingCleanupError('remove', entry, flags, error)
  }
}

export function cleanStagingEntry(
  path: string,
  flags: string | undefined,
  remove: () => void,
): void {
  try {
    remove()
  } catch (error) {
    const entry = (error as NodeJS.ErrnoException | undefined)?.path ?? path

    throw stagingCleanupError('remove', entry, flags, error)
  }
}

export function removeStagingFolder(
  path: string,
  flags: string | undefined,
): void {
  cleanStagingEntry(path, flags, () => rmdirSync(path))
}

export function moveStagingEntry(options: {
  from: string
  to: string
  stagingEntry: string
  flags: string | undefined
  check: () => void
}): void {
  const { from, to, stagingEntry, flags, check } = options
  const identity = fileIdentity(from)

  try {
    retryRename(
      () => renameDirectoryNoReplace(from, to),
      () => {
        check()

        if (fileIdentity(from) !== identity)
          throw new Error(
            `${portablePath(from)} changed during skill recovery.`,
          )
      },
    )
  } catch (error) {
    // The destination's own message already names the folder to move aside.
    if (error instanceof DestinationExists) throw error

    throw stagingCleanupError('move', stagingEntry, flags, error)
  }
}

function stagingCleanupError(
  action: 'remove' | 'move',
  path: string,
  flags: string | undefined,
  cause: unknown,
): Error {
  const code = (cause as NodeJS.ErrnoException | undefined)?.code
  const reason = code === undefined ? '' : ` (${code})`
  const step = scopedCommand('atlas sync', flags)
  const denied = code === 'EACCES' || code === 'EPERM'

  const fix = denied
    ? 'Restore access to the entry and its parent folder.'
    : 'Fix the cause of that error.'

  return new Error(
    `Atlas cannot ${action} the staging entry ${portablePath(path)}${reason}. Atlas keeps the journal. ${fix} Then run ${step}.`,
    { cause },
  )
}
