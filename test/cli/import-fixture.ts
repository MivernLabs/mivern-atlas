import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { childEnvironment, cliSupport } from '../support/index.ts'

const { cli, fixture } = cliSupport

export function setup(overrides: Record<string, string> = {}) {
  const cwd = fixture()
  const home = fixture()

  const atlas = (...args: string[]) => {
    const result = Bun.spawnSync([process.execPath, cli, ...args], {
      cwd,
      env: childEnvironment({
        HOME: home,
        USERPROFILE: home,
        NO_COLOR: '1',
        CODEX_HOME: undefined,
        COPILOT_HOME: undefined,
        ...overrides,
      }),
    })

    return {
      code: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    }
  }

  return {
    cwd,
    home,
    atlas,
    run: (...args: string[]) => atlas('import', ...args),
  }
}

export function put(
  root: string,
  path: string,
  value: string | Uint8Array,
): void {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, value)
}

export function read(root: string, path: string): string {
  return readFileSync(join(root, path), 'utf8')
}
