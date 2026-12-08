import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { expect, test } from 'bun:test'
import { json, mcpFixtures, read } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const userScope = ['--scope', 'user']
const command = ['--', 'node', 'tools.js']
const remove = ['mcp', 'remove', 'tools']

function addWith(...flags: string[]): string[] {
  return ['mcp', 'add', 'tools', '--host', 'zed', ...flags, ...command]
}

// Zed reads %APPDATA%\Zed on Windows and ignores XDG_CONFIG_HOME on macOS.
function userSettings(home: string, base: string): string {
  if (process.platform === 'win32') return join(base, 'Zed', 'settings.json')

  return process.platform === 'darwin'
    ? join(home, '.config', 'zed', 'settings.json')
    : join(base, 'zed', 'settings.json')
}

function userBase(root: string): Record<string, string> {
  const base = join(root, 'config-base')

  return process.platform === 'win32'
    ? { APPDATA: base }
    : { XDG_CONFIG_HOME: base }
}

test('Zed and Gemini CLI sharing one settings file both fail and write nothing', () => {
  const { home, run, calls } = workspace()
  expect(run(['init', ...userScope]).code).toBe(0)

  const gemini = join(home, '.gemini')
  mkdirSync(gemini, { recursive: true })
  writeFileSync(join(gemini, 'settings.json'), '{}\n')

  const base = join(
    home,
    ...(process.platform === 'win32' ? ['AppData', 'Roaming'] : ['.config']),
  )

  const zed = dirname(userSettings(home, base))
  mkdirSync(dirname(zed), { recursive: true })
  symlinkSync(gemini, zed, process.platform === 'win32' ? 'junction' : 'dir')

  for (const hosts of [
    ['zed', 'gemini'],
    ['gemini', 'zed'],
  ]) {
    const result = run([
      'mcp',
      'add',
      'tools',
      ...userScope,
      ...hosts.flatMap((host) => ['--host', host]),
      ...command,
    ])

    expect(result.code).toBe(1)
    expect(result.err).toContain('MCP tools (zed)')
    expect(result.err).toContain('MCP tools (gemini)')

    expect(result.err).toContain(
      'but use different MCP writers: gemini, zed. Give each host its own config directory.',
    )

    expect(read(join(gemini, 'settings.json'))).toBe('{}\n')
  }

  expect(calls()).toEqual([])
})

test('Zed creates user settings in the platform config folder', () => {
  const { root, home, run } = workspace()
  expect(run(['init', ...userScope]).code).toBe(0)

  const env = userBase(root)
  const file = userSettings(home, Object.values(env)[0] ?? '')
  const added = run(addWith(...userScope), env)
  expect(added.err).toBe('')
  expect(added.code).toBe(0)

  expect(json(file)).toEqual({
    context_servers: { tools: { command: 'node', args: ['tools.js'] } },
  })

  expect(run([...remove, ...userScope], env).code).toBe(0)
  expect(json(file)).toEqual({ context_servers: {} })
})

test('Zed shows a user settings warning path from the home', () => {
  const { home, run } = workspace()
  expect(run(['init', ...userScope]).code).toBe(0)

  const base = join(
    home,
    ...(process.platform === 'win32' ? ['AppData', 'Roaming'] : ['.config']),
  )

  const file = userSettings(home, base)
  mkdirSync(dirname(file), { recursive: true })

  writeFileSync(
    file,
    '{ "macos": { "context_servers": { "tools": { "command": "mac" } } } }\n',
  )

  const shown = '~/' + relative(home, file).replaceAll('\\', '/')
  const added = run(addWith(...userScope))
  expect(added.code).toBe(0)

  expect(added.err).toContain(
    `Zed reads macos.context_servers.tools in ${shown} instead of the entry Atlas manages.`,
  )
})

test('Zed ignores APPDATA and XDG_CONFIG_HOME under --home', () => {
  const { root, run } = workspace()
  const home = join(root, 'selected')
  mkdirSync(home)
  const flags = [...userScope, '--home', home]
  expect(run(['init', ...flags]).code).toBe(0)

  const file = userSettings(
    home,
    join(home, process.platform === 'win32' ? 'AppData/Roaming' : '.config'),
  )

  const env = userBase(root)
  expect(run(addWith(...flags), env).code).toBe(0)
  expect(existsSync(file)).toBe(true)
  expect(existsSync(join(root, 'config-base'))).toBe(false)
})
