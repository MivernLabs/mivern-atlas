import { dirname, join } from 'node:path'
import { hostname } from 'node:os'
import { randomUUID } from 'node:crypto'
import {
  mkdirSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { stat, fileIdentity, readBytes } from './writes.ts'
import { renameDirectoryNoReplace } from './directory-exchange.ts'

// Atlas takes a write lock by creating its folder, which fails while the
// folder exists. The folder holds owner.json with the process that took it:
// its pid, the machine's host name and when the process started. A lock
// whose process is gone on this machine is stale. Atlas cannot read another
// process's start time on every platform, so a pid that a new process
// reuses keeps the lock held, which only blocks.
const ownerFile = 'owner.json'

type LockOwner = { pid: number; host: string; started: string }

export type HeldLock = { release: () => void }

// Takes the lock at path. A stale lock of this machine is taken over. A lock
// of a running process, of another machine or without an owner file throws
// the error held returns.
export function takeLock(path: string, held: () => Error): HeldLock {
  for (let attempt = 0; ; attempt++) {
    try {
      mkdirSync(path)
    } catch (error) {
      if (!stat(path)) throw error
      if (attempt < 2 && clearStaleLock(path)) continue

      throw held()
    }

    const identity = fileIdentity(path)

    try {
      writeFileSync(join(path, ownerFile), JSON.stringify(owner()) + '\n', {
        flag: 'wx',
      })
    } catch (error) {
      rmSync(join(path, ownerFile), { force: true })
      rmdirSync(path)

      throw error
    }

    return {
      release() {
        if (fileIdentity(path) !== identity) return

        rmSync(join(path, ownerFile), { force: true })
        rmdirSync(path)
      },
    }
  }
}

// Whether the lock at path belongs to a process of this machine that is no
// longer running. A lock without a readable owner file is never stale.
export function staleLock(path: string): LockOwner | undefined {
  const found = lockOwner(path)

  if (!found || found.host !== hostname() || running(found.pid)) return

  return found
}

function owner(): LockOwner {
  return {
    pid: process.pid,
    host: hostname(),
    started: new Date(Date.now() - process.uptime() * 1000).toISOString(),
  }
}

function lockOwner(path: string): LockOwner | undefined {
  try {
    const data = JSON.parse(
      readBytes(join(path, ownerFile))?.toString('utf8') ?? 'null',
    )

    return data &&
      Number.isSafeInteger(data.pid) &&
      data.pid > 0 &&
      typeof data.host === 'string' &&
      data.host.length > 0
      ? data
      : undefined
  } catch {
    return undefined
  }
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

// Moves a stale lock aside under a name the state ignore file covers, then
// deletes its owner file and folder. Rename is atomic, so of two commands
// that find the same stale lock only one moves it. When the folder it moved
// is not the stale lock it read, a new lock arrived in between, and Atlas
// puts it back.
function clearStaleLock(path: string): boolean {
  const identity = fileIdentity(path)
  const stale = staleLock(path)

  if (!stale || readdirSync(path).some((name) => name !== ownerFile))
    return false

  const aside = join(dirname(path), `.atlas-write-lock-${randomUUID()}`)

  try {
    renameSync(path, aside)
  } catch (error) {
    // Another command took the stale lock over first.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true

    throw error
  }

  const moved = lockOwner(aside)

  if (
    fileIdentity(aside) !== identity ||
    JSON.stringify(moved) !== JSON.stringify(stale) ||
    readdirSync(aside).some((name) => name !== ownerFile)
  ) {
    try {
      renameDirectoryNoReplace(aside, path)
    } catch {
      // The lock is held again, and the folder stays aside for the user.
    }

    return false
  }

  rmSync(join(aside, ownerFile), { force: true })
  rmdirSync(aside)

  return true
}
