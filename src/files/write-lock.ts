import { dirname, join } from 'node:path'
import { hostname } from 'node:os'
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
} from './directory-exchange.ts'
import { machineIdentity } from './machine.ts'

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
const ownerFile = 'owner.json'
const asidePrefix = '.atlas-write-lock-'
const claimName = /^claim-([1-9]\d{0,8})\.json$/

// A temporary owner or claim file without a readable owner is left by a
// crash between creating and writing it. A running command writes it right
// away, so after this long the file counts as abandoned.
const unwritten = 60_000

// How often a command tries again when the lock it found moved away before
// it could read or take it over.
const attempts = 10

// machine is the hash of this machine's identity, or null when Atlas could
// not read it. A lock of an Atlas build before machine identities has only
// the host name.
type LockOwner = {
  pid: number
  host: string
  machine?: string | null
  started: string
}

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

// What doctor reports for a lock that staleLock accepts.
export const staleLockMessage =
  'Atlas has a write lock of a process that no longer runs on this machine. The next Atlas command takes it over.'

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
// longer runs, the folder must hold only owner and claim files, and the
// newest claim must belong to a stopped process of this machine too.
function takeover(path: string): { owner: Buffer; newest: number } | undefined {
  const owner = readBytes(join(path, ownerFile))
  const found = owner && parseOwner(owner)

  if (!found || !stale(found)) return

  const numbers = claims(readdirSync(path))

  if (!numbers) return

  const newest = numbers.at(-1) ?? 0

  if (newest > 0) {
    const claim = lockOwner(join(path, `claim-${newest}.json`))

    if (!claim || !stale(claim)) return
  }

  return { owner, newest }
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

function ownerText(): string {
  const owner: LockOwner = {
    pid: process.pid,
    host: hostname(),
    machine: machineIdentity() ?? null,
    started: new Date(Date.now() - process.uptime() * 1000).toISOString(),
  }

  return JSON.stringify(owner) + '\n'
}

function lockOwner(file: string): LockOwner | undefined {
  try {
    const bytes = readBytes(file)

    return bytes && parseOwner(bytes)
  } catch {
    return undefined
  }
}

function parseOwner(bytes: Buffer): LockOwner | undefined {
  try {
    const data = JSON.parse(bytes.toString('utf8'))

    return data &&
      Number.isSafeInteger(data.pid) &&
      data.pid > 0 &&
      typeof data.host === 'string' &&
      data.host.length > 0 &&
      (data.machine === undefined ||
        data.machine === null ||
        typeof data.machine === 'string')
      ? data
      : undefined
  } catch {
    return undefined
  }
}

function stale(owner: LockOwner): boolean {
  return local(owner) && !running(owner.pid)
}

// Whether the owner is a process of this machine. An owner with a machine
// identity matches only this machine's identity, so an unknown identity on
// either side is never local. An owner without one, from a build before
// machine identities, matches by host name.
function local(owner: LockOwner): boolean {
  if (owner.machine === undefined) return owner.host === hostname()

  const here = machineIdentity()

  return here !== undefined && owner.machine === here
}

// process.kill with signal 0 only checks the process. ESRCH means no such
// process. EPERM means it runs under another user, so it counts as running,
// as does any other error.
function running(pid: number): boolean {
  try {
    process.kill(pid, 0)

    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

// Whether no running command holds an owner or claim file in a folder that
// is not the lock: its process stopped, or it never got an owner and is old
// enough that no command is still writing one. A claim in the lock folder
// always has its owner, so takeover reads it without this grace period.
function abandoned(file: string): boolean {
  const owner = lockOwner(file)

  if (owner) return stale(owner)

  const info = stat(file)

  return info !== undefined && Date.now() - info.mtimeMs > unwritten
}

// The claim numbers in a lock folder, or undefined when it holds anything
// else, which keeps the lock held.
function claims(names: string[]): number[] | undefined {
  const numbers: number[] = []

  for (const name of names) {
    if (name === ownerFile) continue

    const found = claimName.exec(name)

    if (!found) return undefined

    numbers.push(Number(found[1]))
  }

  return numbers.sort((first, second) => first - second)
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
// hard links, a rename that refuses an existing file takes its place. A lock
// folder that moved away throws ENOENT.
function publishClaim(folder: string, claim: string): boolean {
  const built = buildLock(folder)
  const file = join(built, ownerFile)

  try {
    try {
      linkSync(file, claim)

      return true
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code

      if (code === 'EEXIST') return false
      if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EXDEV')
        throw error
    }

    try {
      renameDirectoryNoReplace(file, claim)

      return true
    } catch (error) {
      if (error instanceof DestinationExists) return false
      if (!stat(dirname(claim)))
        throw Object.assign(new Error('The lock moved.'), { code: 'ENOENT' })

      throw error
    }
  } finally {
    removeOwned(built)
  }
}

// Deletes the owner and claim files of a lock folder that this process
// moved aside or built, then the folder. rmdir keeps a folder that still
// holds anything, such as a claim that another command is about to remove.
function removeOwned(folder: string): void {
  const names = readdirSync(folder)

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
    if (!name.startsWith(asidePrefix)) continue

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
