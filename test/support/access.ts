import { chmodSync, statSync } from 'node:fs'
import { userInfo } from 'node:os'
import { childEnvironment } from './child-environment.ts'

// The error Bun reports for a denied read. Windows maps ERROR_ACCESS_DENIED to EPERM.
export const deniedError =
  process.platform === 'win32'
    ? { code: 'EPERM', text: 'EPERM: operation not permitted' }
    : { code: 'EACCES', text: 'EACCES: permission denied' }

// Runs `body` while the current user cannot read or search `path`, then
// restores access. POSIX clears the mode bits. Windows ignores mode bits, so
// on Windows the helper adds an ACL entry that denies the user full control.
// Directories pass the entry to their contents. The owner keeps the right to
// change the ACL, so removing the entry afterwards still works.
export function withoutAccess<T>(path: string, body: () => T): T {
  const entry = statSync(path)

  if (process.platform !== 'win32') {
    chmodSync(path, 0)

    try {
      return body()
    } finally {
      chmodSync(path, entry.mode & 0o7777)
    }
  }

  const user = process.env.USERNAME

  if (!user) throw new Error('USERNAME is not set, so access cannot be denied.')

  const inherit = entry.isDirectory() ? '(OI)(CI)' : ''
  icacls(path, '/deny', `${user}:${inherit}F`)

  try {
    return body()
  } finally {
    icacls(path, '/remove:d', user)
  }
}

// Runs `body` while the current user can read the folder at `path` but
// cannot create entries in it, then restores access. POSIX clears the write
// bits. On Windows the helper denies the user the rights to add files and
// folders, which Windows reports as EPERM.
export function withoutWriteAccess<T>(path: string, body: () => T): T {
  const entry = statSync(path)

  if (process.platform !== 'win32') {
    chmodSync(path, entry.mode & 0o7555)

    try {
      return body()
    } finally {
      chmodSync(path, entry.mode & 0o7777)
    }
  }

  const user = process.env.USERNAME

  if (!user) throw new Error('USERNAME is not set, so access cannot be denied.')

  icacls(path, '/deny', `${user}:(WD,AD)`)

  try {
    return body()
  } finally {
    icacls(path, '/remove:d', user)
  }
}

function icacls(...args: string[]) {
  const result = Bun.spawnSync(['icacls', ...args], {
    env: childEnvironment({}),
  })

  if (result.exitCode !== 0) {
    throw new Error(
      `icacls ${args.join(' ')} exited with ${result.exitCode}: ${result.stdout.toString()}${result.stderr.toString()}`,
    )
  }
}

// Runs `body` while a macOS ACL entry denies the current user reading the
// attributes of each path, then removes every ACL entry of those paths.
// lstat of such a path fails with EACCES, while its folder stays listable
// and searchable. chmod -a cannot read the entry it would remove, so the
// helper clears the whole ACL, and each path must start without one.
export function withoutAttributes<T>(paths: string[], body: () => T): T {
  const entry = `user:${userInfo().username} deny readattr`
  const denied: string[] = []

  try {
    for (const path of paths) {
      chmod('+a', entry, path)
      denied.push(path)
    }

    return body()
  } finally {
    for (const path of denied) chmod('-N', path)
  }
}

function chmod(...args: string[]) {
  const result = Bun.spawnSync(['chmod', ...args], {
    env: childEnvironment({}),
  })

  if (result.exitCode !== 0) {
    throw new Error(
      `chmod ${args.join(' ')} exited with ${result.exitCode}: ${result.stderr.toString()}`,
    )
  }
}
