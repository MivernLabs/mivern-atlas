import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  accessSync,
  constants,
  mkdirSync,
  readdirSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { stat } from './writes.ts'
import { isAccessDenied, portablePath } from './paths.ts'
import { canCreateWindowsSubdirectory } from './windows-directory-access.ts'
import { warnLeftLockFolder } from './lock-moves.ts'
import { busy } from './rename-retry.ts'
import {
  ownerFile,
  claimName,
  ownerText,
  lockOwner,
  lockOwnerState,
} from './lock-owner.ts'

// Temporary, released and replaced locks, and the folders that claims take
// shape in, sit next to the lock path under the .atlas-write-lock- prefix,
// which the state ignore file covers.
export const asidePrefix = '.atlas-write-lock-'

// The names Atlas gives those folders. Cleanup touches no other folder, so a
// folder that only shares the prefix stays.
const asideName =
  /^\.atlas-write-lock-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function deniedLockFolder(error: unknown): boolean {
  return (
    isAccessDenied(error) || (error as NodeJS.ErrnoException).code === 'EROFS'
  )
}

function lockParentError(folder: string, cause?: unknown): Error {
  return new Error(
    `Atlas cannot create a write lock in "${portablePath(folder)}". Grant permission to create folders there, then rerun the command.`,
    { cause },
  )
}

// Doctor checks the right to create a subdirectory without creating one.
// On Windows the directory ACL decides that right.
export function checkWriteLockParent(folder: string): void {
  if (process.platform === 'win32') {
    if (!canCreateWindowsSubdirectory(folder)) throw lockParentError(folder)

    return
  }

  try {
    accessSync(folder, constants.W_OK | constants.X_OK)
  } catch (error) {
    if (!deniedLockFolder(error)) throw error

    throw lockParentError(folder, error)
  }
}

// A new folder under a temporary name with this process's owner file. A
// cleanup by another command can remove the folder while it is still empty,
// so Atlas then builds another.
export function buildLock(folder: string): string {
  for (;;) {
    const built = join(folder, `${asidePrefix}${randomUUID()}`)

    try {
      mkdirSync(built)
    } catch (error) {
      if (!deniedLockFolder(error)) throw error

      throw lockParentError(folder, error)
    }

    try {
      writeFileSync(join(built, ownerFile), ownerText(), { flag: 'wx' })

      return built
    } catch (error) {
      if (removeBuilt(built) === 'gone') continue

      throw error
    }
  }
}

// Removes a folder whose owner file this process could not create. 'gone'
// means another command's cleanup removed the folder first. The create fails
// with ENOENT, or EINVAL on macOS, once the folder is gone. On Windows the CI
// failure in issue #107 shows that the folder can still show after the failed
// create and be gone by this rmdir. Windows deletes a folder in two steps, so
// the create likely failed while another command's deletion was pending.
function removeBuilt(built: string): 'removed' | 'gone' {
  try {
    rmdirSync(built)

    return 'removed'
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'gone'

    throw error
  }
}

// Deletes the owner and claim files of a lock folder that this process
// moved aside or built, then the folder. rmdir keeps a folder that still
// holds anything, such as a claim that another command is about to remove.
// Another command's cleanup may already have removed the folder once it was
// empty, as after this command's claim moved out of it. On Windows a folder
// or file that another command reads at that moment stays too, and Atlas
// says so. The folder sits aside, and removeLeftovers deletes it once no
// running command holds what it contains.
export function removeOwned(folder: string, warned: Set<string>): void {
  const inUse = 'Windows reports it in use. The next Atlas command deletes it'

  let names: string[]

  try {
    names = readdirSync(folder)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    if (!busy(error)) throw error

    warnLeftLockFolder(folder, inUse, warned)

    return
  }

  for (const name of names) {
    if (name !== ownerFile && !claimName.test(name)) continue

    try {
      rmSync(join(folder, name), { force: true })
    } catch (error) {
      if (!busy(error)) throw error

      warnLeftLockFolder(folder, inUse, warned)

      return
    }
  }

  try {
    rmdirSync(folder)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code

    if (code === 'ENOTEMPTY' || code === 'EEXIST' || code === 'ENOENT') return
    if (!busy(error)) throw error

    warnLeftLockFolder(folder, inUse, warned)
  }
}

// While holding the lock, remove empty leftover folders and folders with
// only abandoned owner and claim entries. On POSIX this includes old links,
// which cleanup unlinks without following. Extra entries and Windows links
// stay. Cleanup can remove a newly built folder before its owner is written.
// When that happens, buildLock builds another one.
export function removeLeftovers(folder: string, warned: Set<string>): void {
  for (const { path: leftover, names } of abandonedLocks(folder)) {
    try {
      for (const entry of names) {
        try {
          unlinkSync(join(leftover, entry))
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
      }

      rmdirSync(leftover)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code

      if (code === 'ENOENT' || code === 'ENOTEMPTY' || code === 'EEXIST')
        continue

      const failure = `deleting it failed with ${code ?? 'an unknown error'}`

      const advice = busy(error)
        ? 'Windows reports the folder is in use or access was denied. If this warning repeats, confirm that no Atlas command is running, then delete it'
        : 'Confirm that no Atlas command is running, then delete it'

      warnLeftLockFolder(leftover, `${failure}. ${advice}`, warned)
    }
  }
}

export function* abandonedLocks(
  folder: string,
): Generator<{ path: string; names: string[] }> {
  for (const name of readdirSync(folder)) {
    if (!asideName.test(name)) continue

    const path = join(folder, name)
    const found = inspectLeftover(path)

    if (found.state === 'abandoned') yield { path, names: found.names }
  }
}

type LeftoverReason = 'unreadable' | 'foreign' | 'unverified' | 'entry'

type Leftover =
  | { state: 'abandoned'; names: string[] }
  | { state: 'gone' | 'live' | LeftoverReason }

// Doctor names the leftover paths that cleanup cannot read or remove.
// A live local owner or claim still holds the folder.
export function keptLeftovers(
  folder: string,
): { path: string; reason: LeftoverReason }[] {
  if (!stat(folder)?.isDirectory()) return []

  const kept: { path: string; reason: LeftoverReason }[] = []

  for (const name of readdirSync(folder)) {
    if (!asideName.test(name)) continue

    const path = join(folder, name)
    const { state } = inspectLeftover(path)

    if (state === 'abandoned' || state === 'live' || state === 'gone') continue

    kept.push({ path, reason: state })
  }

  return kept
}

// Check every entry before deciding whether to report a folder. A live local
// owner or claim takes precedence, then an owner that may still be active
// on another machine. Cleanup checks write and search access before removing
// any entries. Doctor does not attempt deletion, so only cleanup can report
// a delete that fails after this check.
function inspectLeftover(leftover: string): Leftover {
  try {
    const entry = stat(leftover)

    if (entry === undefined) return { state: 'gone' }
    if (!entry.isDirectory()) return { state: 'entry' }

    const names = readdirSync(leftover)

    const states = new Set(
      names.map((name) => inspectLeftoverEntry(leftover, name)),
    )

    if (states.has('live')) return { state: 'live' }
    if (states.has('foreign')) return { state: 'foreign' }
    if (states.has('unverified')) return { state: 'unverified' }
    if (states.has('unreadable')) return { state: 'unreadable' }

    accessSync(dirname(leftover), constants.W_OK | constants.X_OK)

    if (names.length > 0) accessSync(leftover, constants.W_OK | constants.X_OK)

    return { state: 'abandoned', names }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code

    return { state: code === 'ENOENT' ? 'gone' : 'unreadable' }
  }
}

// A recent owner or claim with no valid owner may still be getting written.
const unwritten = 60_000

function inspectLeftoverEntry(
  leftover: string,
  name: string,
): 'stale' | 'live' | Exclude<LeftoverReason, 'entry'> {
  try {
    const file = join(leftover, name)
    const entry = stat(file)

    if (entry === undefined) return 'stale'
    if (name !== ownerFile && !claimName.test(name)) return 'unreadable'

    if (entry.isFile()) {
      const owner = lockOwner(file)

      if (owner !== undefined) return lockOwnerState(owner)
    } else if (!entry.isSymbolicLink() || process.platform === 'win32') {
      // Windows links can be junctions. Leave them for link-only removal.
      return 'unreadable'
    }

    return Date.now() - entry.mtimeMs > unwritten ? 'stale' : 'unreadable'
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT'
      ? 'stale'
      : 'unreadable'
  }
}
