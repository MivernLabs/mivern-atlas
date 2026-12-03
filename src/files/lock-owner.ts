import { hostname } from 'node:os'
import { stat, readBytes, NotRegularFile } from './writes.ts'
import { machineIdentity } from './machine.ts'
import { decodeStateText } from './state-file.ts'

// The owner file of a write lock and its claims, and what makes an owner
// stale: a process of this machine that no longer runs.
export const ownerFile = 'owner.json'
export const claimName = /^claim-([1-9]\d{0,8})\.json$/

// A temporary owner or claim file without a readable owner is left by a
// crash between creating and writing it. A running command writes it right
// away, so after this long the file counts as abandoned.
const unwritten = 60_000

// machine is the hash of this machine's identity, or null when Atlas could
// not read it. A lock of an Atlas build before machine identities has only
// the host name.
export type LockOwner = {
  pid: number
  host: string
  machine?: string | null
  started: string
}

export function ownerText(): string {
  const owner: LockOwner = {
    pid: process.pid,
    host: hostname(),
    machine: machineIdentity() ?? null,
    started: new Date(Date.now() - process.uptime() * 1000).toISOString(),
  }

  return JSON.stringify(owner) + '\n'
}

// The owner an owner or claim file names, or undefined when the file is
// missing, is not a regular file or holds no valid owner. Any other read
// failure throws, also one without an error code, so a file that Atlas
// cannot read, such as one that Windows reports busy while another command
// deletes it, never counts as one without an owner.
export function lockOwner(file: string): LockOwner | undefined {
  let bytes: Buffer | undefined

  try {
    bytes = readBytes(file)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code

    if (
      error instanceof NotRegularFile ||
      code === 'ENOENT' ||
      code === 'ENOTDIR' ||
      code === 'EISDIR'
    )
      return undefined

    throw error
  }

  return bytes && parseOwner(bytes, file)
}

export function parseOwner(bytes: Buffer, file: string): LockOwner | undefined {
  const text = decodeStateText(bytes, file)

  try {
    const data = JSON.parse(text)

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

export function stale(owner: LockOwner): boolean {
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
export function abandoned(file: string): boolean {
  const owner = lockOwner(file)

  if (owner) return stale(owner)

  const info = stat(file)

  return info !== undefined && Date.now() - info.mtimeMs > unwritten
}

// The claim numbers in a lock folder, or undefined when it holds anything
// else, which keeps the lock held.
export function claims(names: string[]): number[] | undefined {
  const numbers: number[] = []

  for (const name of names) {
    if (name === ownerFile) continue

    const found = claimName.exec(name)

    if (!found) return undefined

    numbers.push(Number(found[1]))
  }

  return numbers.sort((first, second) => first - second)
}

// The owner a claim file names. A claim that Atlas cannot read cannot show
// that the lock is stale, so it counts as one without an owner, which keeps
// the lock held.
export function readableOwner(file: string): LockOwner | undefined {
  try {
    return lockOwner(file)
  } catch {
    return undefined
  }
}
