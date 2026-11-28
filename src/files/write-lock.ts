import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  linkSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { stat, fileIdentity, readBytes } from './writes.ts'
import {
  DestinationExists,
  renameDirectoryNoReplace,
  renameNoReplaceOnly,
  atomicNoReplaceAvailable,
} from './directory-exchange.ts'
import {
  ownerFile,
  claimName,
  ownerText,
  lockOwner,
  parseOwner,
  stale,
  abandoned,
  claims,
} from './lock-owner.ts'

// Atlas builds a write lock under a temporary name with owner.json inside,
// then moves it to the lock path with a rename that refuses an existing
// folder. So a lock never exists without its owner: the pid, the machine's
// identity and host name, and when the process started. A lock whose process
// is gone on this machine is stale. Atlas cannot read another process's
// start time on every platform, so a pid that a new process reuses keeps the
// lock held, which only blocks. A lock without an owner file, such as one
// Atlas 0.2.0 took, always blocks.
//
// Temporary, released and replaced locks, and the folders that claims take
// shape in, sit next to the lock path under the .atlas-write-lock- prefix,
// which the state ignore file covers.
const asidePrefix = '.atlas-write-lock-'

// The names Atlas gives those folders. Cleanup touches no other folder, so a
// folder that only shares the prefix stays.
const asideName =
  /^\.atlas-write-lock-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// How often a command tries again when the lock it found moved away before
// it could read or take it over.
const attempts = 10

export type HeldLock = { release: () => void }

// Takes the lock at path. A stale lock of this machine is taken over. A lock
// of a running process, of another machine or without an owner file throws
// the error held returns.
export function takeLock(path: string, held: () => Error): HeldLock {
  const folder = dirname(path)

  for (let attempt = 0; attempt < attempts; attempt++) {
    const built = buildLock(folder)

    try {
      renameDirectoryNoReplace(built, path)
    } catch (error) {
      removeOwned(built)

      if (!(error instanceof DestinationExists)) throw error
      // The holder released the lock after the rename refused it.
      if (!stat(path)) continue
      if (clearStaleLock(path)) continue

      throw held()
    }

    const identity = fileIdentity(path)
    removeLeftovers(folder)

    return {
      // The lock moves aside before Atlas deletes its owner file, so the
      // lock path never holds a lock without an owner.
      release() {
        if (fileIdentity(path) !== identity) return

        const aside = join(folder, `${asidePrefix}${randomUUID()}`)
        renameSync(path, aside)
        removeOwned(aside)
      },
    }
  }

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

// What a takeover of the lock at path starts from, or undefined when the
// lock stays held. The owner must be a process of this machine that no
// longer runs, the folder must hold only owner and claim files, and every
// claim must belong to a stopped process of this machine too. A takeover
// removes every claim, so a claim file that holds anything else keeps the
// lock held and stays as it is.
function takeover(path: string): { owner: Buffer; newest: number } | undefined {
  const owner = readBytes(join(path, ownerFile))
  const found = owner && parseOwner(owner)

  if (!found || !stale(found)) return

  const numbers = claims(readdirSync(path))

  if (!numbers) return

  for (const number of numbers) {
    const claim = lockOwner(join(path, `claim-${number}.json`))

    if (!claim || !stale(claim)) return
  }

  return { owner, newest: numbers.at(-1) ?? 0 }
}

// A new folder under a temporary name with this process's owner file. A
// cleanup by another command can remove the folder while it is still empty,
// so Atlas then builds another.
function buildLock(folder: string): string {
  for (;;) {
    const built = join(folder, `${asidePrefix}${randomUUID()}`)
    mkdirSync(built)

    try {
      writeFileSync(join(built, ownerFile), ownerText(), { flag: 'wx' })

      return built
    } catch (error) {
      // macOS can report EINVAL instead of ENOENT for a folder that another
      // command removed while this one created the file in it.
      if (!stat(built)) continue

      rmdirSync(built)

      throw error
    }
  }
}

// Takes over a stale lock. Returns true when the lock path may be free
// again, so the caller tries to take it, and false when the lock stays held.
// A lock that moved away while the command read it counts as free.
function clearStaleLock(path: string): boolean {
  try {
    return claimStaleLock(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true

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
function claimStaleLock(path: string): boolean {
  const identity = fileIdentity(path)
  const found = takeover(path)

  if (!found) return !stat(path)

  const { owner, newest } = found
  const name = `claim-${newest + 1}.json`
  const claim = join(path, name)

  if (!publishClaim(dirname(path), claim)) return false

  const claimed = fileIdentity(claim)

  const holds = (folder: string) =>
    fileIdentity(join(folder, name)) === claimed &&
    readBytes(join(folder, ownerFile))?.equals(owner) === true &&
    !stat(join(folder, `claim-${newest + 2}.json`))

  if (fileIdentity(path) !== identity || !holds(path)) {
    if (fileIdentity(claim) === claimed) rmSync(claim, { force: true })

    return false
  }

  const aside = join(dirname(path), `${asidePrefix}${randomUUID()}`)
  renameSync(path, aside)

  if (!holds(aside)) {
    try {
      renameDirectoryNoReplace(aside, path)
    } catch {
      // The lock path is taken again, and the folder stays aside.
    }

    return false
  }

  removeOwned(aside)

  return true
}

// Builds this process's owner file in a temporary lock folder next to the
// lock, then links it to claim, which fails when claim exists. Returns false
// when another command took that claim first. Where the file system has no
// hard links, a rename that refuses an existing file takes its place. A
// replacing rename never does, because it could replace a rival's claim, so
// without both the command keeps the lock held and the held message gives
// the manual step. A lock folder that moved away throws ENOENT, also when
// macOS reports EINVAL for the link.
function publishClaim(folder: string, claim: string): boolean {
  const built = buildLock(folder)
  const file = join(built, ownerFile)

  const moved = () =>
    Object.assign(new Error('The lock moved.'), { code: 'ENOENT' })

  try {
    try {
      linkSync(file, claim)

      return true
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code

      if (code === 'EEXIST') return false
      if (!stat(dirname(claim))) throw moved()
      if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EXDEV')
        throw error
    }

    try {
      return renameNoReplaceOnly(file, claim)
    } catch (error) {
      if (error instanceof DestinationExists) return false
      if (!stat(dirname(claim))) throw moved()

      throw error
    }
  } finally {
    removeOwned(built)
  }
}

// Deletes the owner and claim files of a lock folder that this process
// moved aside or built, then the folder. rmdir keeps a folder that still
// holds anything, such as a claim that another command is about to remove.
// Another command's cleanup may already have removed the folder once it was
// empty, as after this command's claim moved out of it.
function removeOwned(folder: string): void {
  let names: string[]

  try {
    names = readdirSync(folder)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return

    throw error
  }

  for (const name of names)
    if (name === ownerFile || claimName.test(name))
      rmSync(join(folder, name), { force: true })

  try {
    rmdirSync(folder)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code

    if (code !== 'ENOTEMPTY' && code !== 'EEXIST' && code !== 'ENOENT')
      throw error
  }
}

// Removes the temporary and replaced lock folders that crashed commands
// left, including the folders that claims take shape in. A folder goes only
// when it is empty, or when it holds only owner and claim files that no
// running command holds. The command holds the
// lock while it does this, and a command that is still building or taking a
// lock is running, so its folder stays.
function removeLeftovers(folder: string): void {
  for (const name of readdirSync(folder)) {
    if (!asideName.test(name)) continue

    const leftover = join(folder, name)

    if (!stat(leftover)?.isDirectory()) continue

    let names: string[]

    try {
      names = readdirSync(leftover)
    } catch {
      continue
    }

    const left =
      claims(names) !== undefined &&
      names.every((entry) => abandoned(join(leftover, entry)))

    if (!left) continue

    try {
      for (const entry of names) rmSync(join(leftover, entry))

      rmdirSync(leftover)
    } catch {
      // Another command removed it first, or it changed. It stays.
    }
  }
}
