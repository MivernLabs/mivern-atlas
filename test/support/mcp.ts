import { symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { cli, fixtureOutsideHome } from './cli.ts'
import { childEnvironment } from './child-environment.ts'
import { put } from './explain.ts'

export function mcpFixture(): {
  area: string
  cwd: string
  home: string
  override: string
  launch: string
  command: string
  args: string[]
  env: Record<string, string>
  invoke: (
    directory: string,
    operands: string[],
  ) => {
    code: number
    stdout: string
    stderr: string
  }
  json: (directory: string, operands: string[], code?: number) => unknown
} {
  const area = fixtureOutsideHome()
  const cwd = join(area, 'project')
  const home = join(area, 'home')
  const override = join(area, 'override')
  const launch = join(cwd, 'app')
  const preload = join(area, 'forbid-network.ts')

  put(
    area,
    'forbid-network.ts',
    'globalThis.fetch = () => { throw new Error("Unexpected fetch") }\n',
  )

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      packs: { core: '1.1.0' },
      scopes: { app: { packs: {} } },
    }),
  )

  put(cwd, '.atlas/rules/project.md', 'Project rule.\n')
  put(cwd, '.atlas/scopes/app/scope.md', 'Scoped rule.\n')
  put(cwd, 'app/index.ts', 'export {}\n')
  put(cwd, 'app/nested/atlas.json', JSON.stringify({ schema: 2, packs: {} }))
  put(home, '.atlas/atlas.json', JSON.stringify({ schema: 2, packs: {} }))
  put(override, '.atlas/atlas.json', JSON.stringify({ schema: 2, packs: {} }))
  put(home, '.atlas/rules/default.md', 'Default home rule.\n')
  put(override, '.atlas/rules/override.md', 'Override home rule.\n')
  put(override, 'work/readme.md', 'An ordinary file below the personal home.\n')
  symlinkSync(home, join(cwd, 'escape'), 'junction')
  symlinkSync(join(home, 'gone'), join(cwd, 'dangling'), 'junction')

  const env = Object.fromEntries(
    Object.entries(
      childEnvironment({
        HOME: home,
        USERPROFILE: home,
        CODEX_HOME: '',
        GEMINI_CLI_HOME: '',
        GEMINI_CLI_SYSTEM_SETTINGS_PATH: join(home, 'system-settings.json'),
        GEMINI_CLI_SYSTEM_DEFAULTS_PATH: join(home, 'system-defaults.json'),
        COPILOT_HOME: '',
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0',
        NO_COLOR: '1',
        FORCE_COLOR: undefined,
      }),
    ).flatMap(([key, value]) =>
      value === undefined ? [] : [[key, value] as const],
    ),
  )

  const command = process.execPath
  const args = ['--preload', preload, cli]

  function invoke(directory: string, operands: string[]) {
    const result = Bun.spawnSync([command, ...args, ...operands], {
      cwd: directory,
      env,
    })

    return {
      code: result.exitCode,
      stderr: result.stderr.toString(),
      stdout: result.stdout.toString(),
    }
  }

  function json(directory: string, operands: string[], code = 0): unknown {
    const result = invoke(directory, [...operands, '--json'])

    expect(result.stderr).toBe('')
    expect(result.code).toBe(code)

    return JSON.parse(result.stdout)
  }

  return { area, cwd, home, override, launch, command, args, env, invoke, json }
}
