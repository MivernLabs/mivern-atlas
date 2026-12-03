import { hostname } from 'node:os'
import { readBytes, NotRegularFile } from './writes.ts'
import { machineIdentity } from './machine.ts'
import { decodeStateText } from './state-file.ts'

// The owner file of a write lock and its claims, and what makes an owner
// stale: a process of this machine that no longer runs.
export const ownerFile = 'owner.json'
export const claimName = /^claim-([1-9]\d{0,8})\.json$/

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
  return lockOwnerState(owner) === 'stale'
}

// A legacy owner names its machine by host name. An owner with a machine
// identity must match this machine's identity.
export function lockOwnerState(
  owner: LockOwner,
): 'live' | 'stale' | 'foreign' | 'unverified' {
  if (owner.machine === undefined) {
    if (owner.host !== hostname()) return 'foreign'
  } else {
    const here = machineIdentity()

    if (owner.machine === null || here === undefined) return 'unverified'
    if (owner.machine !== here) return 'foreign'
  }

  return running(owner.pid) ? 'live' : 'stale'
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
