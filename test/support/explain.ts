import { dirname, join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { type ExplainResult } from '../../src/explain/index.ts'
import { cli, fixtureOutsideHome } from './cli.ts'
import { childEnvironment } from './child-environment.ts'

export function explainFixture(): {
  cwd: string
  home: string
  invoke: (
    args: string[],
    directory?: string,
    overrides?: Record<string, string>,
  ) => { code: number; stdout: string; stderr: string }
} {
  const home = fixtureOutsideHome()
  const cwd = join(home, 'project')

  mkdirSync(cwd)
  const preload = join(home, 'forbid-network.ts')

  writeFileSync(
    preload,
    'globalThis.fetch = () => { throw new Error("Unexpected fetch") }\n',
  )

  const env = childEnvironment({
    HOME: home,
    USERPROFILE: home,
    CODEX_HOME: '',
    GEMINI_CLI_HOME: '',
    GEMINI_CLI_SYSTEM_SETTINGS_PATH: join(home, 'system-settings.json'),
    GEMINI_CLI_SYSTEM_DEFAULTS_PATH: join(home, 'system-defaults.json'),
    COPILOT_HOME: '',
    NO_COLOR: '1',
  })

  function invoke(
    args: string[],
    directory = cwd,
    overrides?: Record<string, string>,
  ) {
    const result = Bun.spawnSync(
      [process.execPath, '--preload', preload, cli, ...args],
      {
        cwd: directory,
        env: { ...env, ...overrides },
      },
    )

    return {
      code: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    }
  }

  return { cwd, home, invoke }
}

export function explanationJson(
  result: ReturnType<ReturnType<typeof explainFixture>['invoke']>,
): ExplainResult {
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)

  return JSON.parse(result.stdout)
}

export function put(cwd: string, file: string, body: string): void {
  const path = join(cwd, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, body)
}
