import { rmSync, realpathSync, mkdtempSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir, userInfo } from 'node:os'
import { inside } from '../../src/files/index.ts'
import { commandStderr } from './command-stderr.ts'
import { childEnvironment } from './child-environment.ts'

export const cli = fileURLToPath(new URL('../../src/main.ts', import.meta.url))

const projects: string[] = []

export function fixture(base = tmpdir()) {
  const cwd = realpathSync(mkdtempSync(join(base, 'atlas-project-')))
  projects.push(cwd)

  return cwd
}

// Claude checks project ancestors. Windows can place TMP inside the real
// account home, so use the account path even with the test home mock active.
export function fixtureOutsideHome(): string {
  const accountHome = userInfo().homedir
  const home = realpathSync(accountHome)
  const publicHome = process.env.PUBLIC ?? join(dirname(accountHome), 'Public')

  const candidates =
    process.platform === 'win32'
      ? [
          process.env.RUNNER_TEMP,
          join(publicHome, 'Documents'),
          publicHome,
          tmpdir(),
        ]
      : [tmpdir(), '/tmp']

  for (const candidate of candidates) {
    if (!candidate) continue

    try {
      const directory = realpathSync(candidate)

      if (!inside(home, directory)) return fixture(directory)
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException

      if (code !== 'ENOENT' && code !== 'EACCES' && code !== 'EPERM')
        throw error
    }
  }

  throw new Error(
    'Set the test temporary directory to a writable folder outside the user home.',
  )
}

export function run(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], {
    cwd,
    env: childEnvironment({}),
  })

  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: commandStderr(result.stderr.toString(), args),
  }
}

export function removeFixtures(): void {
  for (const cwd of projects.splice(0))
    rmSync(cwd, { recursive: true, force: true })
}
