import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { linkSync, readdirSync, rmSync } from 'node:fs'
import { type FileChange } from './file-change.ts'
import { stat, readBytes, NotRegularFile } from './writes.ts'
import { portablePath } from './paths.ts'
import { fileIdentity } from './file-identity.ts'
import {
  DestinationExists,
  renameDirectoryNoReplace,
  renameNoReplaceOnly,
  atomicNoReplaceAvailable,
} from './directory-exchange.ts'
import {
  ownerFile,
  type LockOwner,
  readableOwner,
  parseOwner,
  stale,
  claims,
} from './lock-owner.ts'
import {
  asidePrefix,
  buildLock,
  removeOwned,
  removeLeftovers,
  abandonedLocks,
} from './lock-folders.ts'
import { busy } from './rename-retry.ts'
import {
  lockPresent,
  moveLockFolder,
  warnLeftLockFolder,
} from './lock-moves.ts'

// Atlas builds a write lock under a temporary name with owner.json inside,
// then moves it to the lock path with a rename that refuses an existing
// folder. So a lock never exists without its owner: the pid, the machine's
// identity and host name, and when the process started. A lock whose process
// is gone on this machine is stale. Atlas cannot read another process's
// start time on every platform, so a pid that a new process reuses keeps the
// lock held, which only blocks. A lock without an owner file, such as one
// Atlas 0.2.0 took, always blocks.

// How often a command tries again when the lock it found moved away before
// it could read or take it over.
const attempts = 10

export type HeldLock = { release: () => void }

// Takes the lock at path. A stale lock of this machine is taken over. A lock
// of a running process, of another machine or without an owner file throws
// the error held returns.
export function takeLock(
  path: string,
  held: () => Error,
  warned: Set<string> = new Set(),
): HeldLock {
  const folder = dirname(path)

  // The folder this command built when Windows last reported it busy and no
  // lock stood at the path, as when antivirus software scans a new folder.
  let busySource: string | undefined

  for (let attempt = 0; attempt < attempts; attempt++) {
    const built = buildLock(folder)
    // A rename within a volume keeps the identity on every platform, so the
    // lock takes the identity of the folder this command built. Read after
    // the rename, it could be the one of a lock that another command placed
    // there after a release.
    const identity = fileIdentity(built)

    try {
      renameDirectoryNoReplace(built, path)
    } catch (error) {
      removeOwned(built, warned)

      const refused = error instanceof DestinationExists

      if (!refused && !busy(error)) throw error

      // The holder released the lock after the rename refused it. A busy
      // error with no lock at the path came from the folder this command
      // built, so the command tries again with a new one.
      if (!lockPresent(path)) {
        busySource = refused ? undefined : built
        continue
      }

      // Without a native no-replace rename, the rename first checks the
      // lock path, and Windows can report that entry busy. A busy entry is
      // there, so the command treats the rename as refused.
      busySource = undefined

      if (clearStaleLock(path, warned)) continue

      throw held()
    }

    // The lock moves aside before Atlas deletes its owner file, so the lock
    // path never holds a lock without an owner. A folder that replaced the
    // lock while it moved goes back.
    const release = () => {
      if (identity === undefined || fileIdentity(path) !== identity) return

      const aside = join(folder, `${asidePrefix}${randomUUID()}`)
      const moved = moveLockFolder(path, aside, identity)

      if (moved === 'moved') removeOwned(aside, warned)
      else if (moved === 'other') restoreLock(aside, path, warned)
    }

    removeLeftovers(folder, warned)

    return { release }
  }

  if (busySource !== undefined)
    throw new Error(
      `Windows reports the folder ${portablePath(busySource)} busy, so Atlas cannot take the write lock. A program such as antivirus software may hold it. Wait for it to finish, then run the command again.`,
    )

  throw held()
}

// What doctor reports for a lock that staleLock accepts. Without an atomic
// no-replace rename, a takeover needs hard links, which doctor cannot test
// without writing.
export function staleLockMessage(): string {
  const message =
    'Atlas has a write lock of a process that no longer runs on this machine.'

  return atomicNoReplaceAvailable()
    ? `${message} The next Atlas command takes it over.`
    : `${message} The next Atlas command takes it over where the disk supports hard links. Otherwise confirm that no Atlas process is writing and remove the lock.`
}

// Whether the next command takes over the lock at path. Doctor asks this,
// and clearStaleLock takes over only a lock it accepts.
export function staleLock(path: string): boolean {
  try {
    return takeover(path) !== undefined
  } catch {
    return false
  }
}

export function lockCleanupChanges(
  folder: string,
  locks: readonly string[],
): FileChange[] {
  const changes: FileChange[] = []

  for (const lock of locks) {
    if (!stat(lock)?.isDirectory() || !staleLock(lock)) continue

    for (const name of readdirSync(lock)) {
      changes.push({ path: join(lock, name), action: 'delete' })
    }
  }

  for (const { path, names } of abandonedLocks(folder)) {
    for (const name of names)
      changes.push({ path: join(path, name), action: 'delete' })
  }

  return changes
}

// What a takeover of the lock at path starts from, or undefined when the
// lock stays held. The owner must be a process of this machine that no
// longer runs, the folder must hold only owner and claim files, and every
// claim must belong to a stopped process of this machine too. A takeover
// removes every claim, so a claim file that holds anything else keeps the
// lock held and stays as it is.
function takeover(path: string): { owner: Buffer; newest: number } | undefined {
  const file = join(path, ownerFile)
  let owner: Buffer | undefined

  try {
    owner = readBytes(file)
  } catch (error) {
    if (error instanceof NotRegularFile) return

    throw error
  }

  if (owner === undefined) return

  let found: LockOwner | undefined

  try {
    found = parseOwner(owner, file)
  } catch {
    // An owner that fails decoding cannot prove the lock stale.
    return
  }

  if (!found || !stale(found)) return

  const numbers = claims(readdirSync(path))

  if (!numbers) return

  for (const number of numbers) {
    const claim = readableOwner(join(path, `claim-${number}.json`))

    if (!claim || !stale(claim)) return
  }

  return { owner, newest: numbers.at(-1) ?? 0 }
}

// Takes over a stale lock. Returns true when the lock path may be free
// again, so the caller tries to take it, and false when the lock stays held.
// A lock that moved away while the command read it counts as free.
// Windows reports EPERM, EACCES or EBUSY for an entry of the lock that
// another command is deleting or holds open, so the lock counts as held and
// a rerun takes it. Atlas never counts such an entry as missing.
function clearStaleLock(path: string, warned: Set<string>): boolean {
  try {
    return claimStaleLock(path, warned)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true
    if (busy(error)) return false

    throw error
  }
}

// A command first publishes the next claim file in the lock folder with a
// link that refuses an existing file, so of two commands only one gets each
// number, and a claim never sits at its path without its owner. It takes the
// next number only when the newest claim belongs to a stopped process, so
// while a running command holds the newest claim no other command claims the
// lock. After its claim, the command checks that the folder still holds the
// stale owner it read and no newer claim. A new lock that replaced the stale
// one has another owner, so the command removes its claim and treats the
// lock as held. The claim holder then moves the folder aside and checks that
// the moved folder holds its claim before it deletes anything.
function claimStaleLock(path: string, warned: Set<string>): boolean {
  const identity = fileIdentity(path)
  const found = takeover(path)

  if (!found || identity === undefined) return !stat(path)

  const { owner, newest } = found
  const name = `claim-${newest + 1}.json`
  const claim = join(path, name)

  if (!publishClaim({ lock: path, name, identity, warned })) return false

  const claimed = fileIdentity(claim)

  // The claim moved away with its lock, so the lock is no longer the stale one.
  if (claimed === undefined) return false

  const holds = (folder: string) =>
    fileIdentity(join(folder, name)) === claimed &&
    readBytes(join(folder, ownerFile))?.equals(owner) === true &&
    !stat(join(folder, `claim-${newest + 2}.json`))

  if (fileIdentity(path) !== identity || !holds(path)) {
    if (fileIdentity(claim) === claimed) rmSync(claim, { force: true })

    return false
  }

  const aside = join(dirname(path), `${asidePrefix}${randomUUID()}`)
  const moved = moveLockFolder(path, aside, identity)

  // The stale lock vanished or another lock replaced it, so the command
  // tries the lock path again, as when it finds no lock there.
  if (moved === 'changed') return !stat(path)

  if (moved === 'other' || !holds(aside)) {
    restoreLock(aside, path, warned)

    return false
  }

  removeOwned(aside, warned)

  return true
}

// Puts a lock folder that another command placed at the lock path back
// there. When the path is taken again, the folder stays aside, unchanged,
// and Atlas says so.
function restoreLock(aside: string, path: string, warned: Set<string>): void {
  try {
    renameDirectoryNoReplace(aside, path)
  } catch {
    warnLeftLockFolder(
      aside,
      'it is not the lock this command held and the lock path is taken again. Confirm that no Atlas process is running, then delete it',
      warned,
    )
  }
}

// Builds this process's owner file in a temporary lock folder next to the
// lock, then links it to claim, which fails when claim exists. Returns false
// when another command took that claim first. Where the file system has no
// hard links, a rename that refuses an existing file takes its place. A
// replacing rename never does, because it could replace a rival's claim, so
// without both the command keeps the lock held and the held message gives
// the manual step. The lock path can vanish or hold a replacement by the
// time a failed link returns, and macOS can report EINVAL in either case.
function publishClaim({
  lock,
  name,
  identity,
  warned,
}: {
  lock: string
  name: string
  identity: string
  warned: Set<string>
}): boolean {
  const claim = join(lock, name)
  const built = buildLock(dirname(lock))
  const file = join(built, ownerFile)

  const replaced = () => {
    const current = fileIdentity(lock)

    if (current === undefined)
      throw Object.assign(new Error('The lock moved.'), { code: 'ENOENT' })

    return current !== identity
  }

  try {
    try {
      linkSync(file, claim)

      return true
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code

      if (code === 'EEXIST') return false
      if (replaced()) return false
      if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EXDEV')
        throw error
    }

    try {
      return renameNoReplaceOnly(file, claim)
    } catch (error) {
      if (error instanceof DestinationExists) return false
      if (replaced()) return false

      throw error
    }
  } finally {
    removeOwned(built, warned)
  }
}
