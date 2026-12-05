import { realpathSync, renameSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { writeStderr } from '../terminal/index.ts'
import { portablePath } from './paths.ts'
import { fileIdentity } from './file-identity.ts'
import { stat } from './writes.ts'

import { busy, retryRename } from './rename-retry.ts'

// What a move of a lock folder did. "changed" means the folder at from was
// no longer the expected one, so nothing moved. "other" means a folder
// moved, but it is not the expected one, because another command replaced
// it between the check and the rename.
export type LockMove = 'moved' | 'changed' | 'other'

// Moves the lock folder at from to to while from still holds the folder with
// the expected identity. On Windows a busy rename tries again for up to a
// second, as graceful-fs does for npm, and Atlas checks the folder again
// before each attempt, because another command may take the path meanwhile.
// Tests pass the platform and the rename.
export function moveLockFolder(
  from: string,
  to: string,
  expected: string,
  options: {
    platform?: NodeJS.Platform
    rename?: (from: string, to: string) => void
  } = {},
): LockMove {
  const { platform = process.platform, rename = renameSync } = options

  const moved = retryRename(
    () => rename(from, to),
    () => fileIdentity(from) === expected,
    platform,
  )

  if (!moved) return 'changed'

  return fileIdentity(to) === expected ? 'moved' : 'other'
}

// Atlas reports a lock folder it leaves next to the lock. A lock release runs
// after the command printed its result, where no other report reaches the
// user, so the warning goes to stderr. When the caller passes warned, each
// folder prints at most one warning across the locks a command takes.
export function warnLeftLockFolder(
  folder: string,
  reason: string,
  warned?: Set<string>,
): void {
  if (warned !== undefined) {
    const key = leftoverKey(folder)

    if (warned.has(key)) return

    warned.add(key)
  }

  writeStderr(
    `Warning: Atlas left the lock folder ${portablePath(folder)}, because ${reason}.\n`,
  )
}

// Identifies a lock folder across path spellings, such as a symlinked root
// and its resolved form. Each lock folder name carries a random UUID, so the
// resolved parent path plus the name identifies one folder. When Atlas cannot
// resolve the parent, the key is the absolute path. If the parent resolves for
// one lock and not the other, the warning prints twice, which is harmless.
function leftoverKey(folder: string): string {
  try {
    return join(realpathSync(dirname(folder)), basename(folder))
  } catch {
    return resolve(folder)
  }
}

// Whether a lock sits at path. An entry that Windows reports busy is there.
export function lockPresent(path: string): boolean {
  try {
    return stat(path) !== undefined
  } catch (error) {
    if (busy(error)) return true

    throw error
  }
}
