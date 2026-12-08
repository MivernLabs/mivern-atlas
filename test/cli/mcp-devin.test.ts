import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { portablePath } from '../../src/files/index.ts'
import { json, mcpFixtures, read } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const userScope = ['--scope', 'user']
const command = ['--', 'node', 'tools.js']

function addWith(...flags: string[]): string[] {
  return ['mcp', 'add', 'tools', '--host', 'devin', ...flags, ...command]
}

const windows = process.platform === 'win32'
const configVariable = windows ? 'APPDATA' : 'XDG_CONFIG_HOME'

test('Devin adds and removes project entries through its CLI and reads JSON with comments', () => {
  const { cwd, installs, run, calls } = workspace()
  const file = join(cwd, '.devin', 'mcp_config.json')
  mkdirSync(dirname(file), { recursive: true })

  writeFileSync(
    file,
    `{
  // team servers
  "mcpServers": {
    "other": { "command": "other", "disabled": true, },
  },
}
`,
  )

  const added = run(addWith())
  expect(added.err).toBe('')
  expect(added.code).toBe(0)

  expect(added.out).toContain(
    'MCP tools (devin)  .devin/mcp_config.json  Installed.',
  )

  expect(json(file).mcpServers).toEqual({
    other: { command: 'other', disabled: true },
    tools: { command: 'node', args: ['tools.js'], transport: 'stdio' },
  })

  expect(json(installs).installs).toEqual([
    expect.objectContaining({ host: 'devin', file, scope: 'project' }),
  ])

  expect(run(['mcp', 'remove', 'tools']).code).toBe(0)

  expect(json(file).mcpServers).toEqual({
    other: { command: 'other', disabled: true },
  })

  expect(calls()).toEqual([
    ['mcp', 'add', '-s', 'project', 'tools', '--', 'node', 'tools.js'],
    ['mcp', 'remove', '-s', 'project', 'tools'],
  ])
})

test('Devin refuses environment references before running its CLI', () => {
  const { run, calls, snapshot } = workspace()
  const before = snapshot()
  const result = run(addWith('--env', 'TOOLS_TOKEN'))

  expect(result.code).toBe(1)
  expect(result.err).toContain('Unsupported host or scope.')

  expect(result.err).toContain(
    'Devin does not document environment reference expansion for stdio env values, and Devin CLI 3000.15.14 passed them to the server unexpanded.',
  )

  expect(snapshot()).toEqual(before)
  expect(calls()).toEqual([])
})

test('Devin user scope follows the platform config folder and passes it to the CLI', () => {
  const { home, run } = workspace()
  expect(run(['init', ...userScope]).code).toBe(0)
  const config = join(home, 'config')
  const file = join(config, 'devin', 'mcp_config.json')

  const added = run(addWith(...userScope), { [configVariable]: config })
  expect(added.err).toBe('')
  expect(added.code).toBe(0)
  expect(json(file).mcpServers.tools).toMatchObject({ command: 'node' })

  expect(
    run(['mcp', 'remove', 'tools', ...userScope], {
      [configVariable]: config,
    }).code,
  ).toBe(0)

  expect(json(file).mcpServers).toEqual({})
})

test.skipIf(windows)(
  'Devin ignores the config folder variable under --home',
  () => {
    const { root, run } = workspace()
    const home = join(root, 'selected')
    mkdirSync(home)
    const flags = [...userScope, '--home', home]
    expect(run(['init', ...flags]).code).toBe(0)
    const outside = join(root, 'outside')

    const file = windows
      ? join(home, 'AppData', 'Roaming', 'devin', 'mcp_config.json')
      : join(home, '.config', 'devin', 'mcp_config.json')

    expect(run(addWith(...flags), { [configVariable]: outside }).code).toBe(0)
    expect(read(file)).toContain('"tools"')
    expect(existsSync(outside)).toBe(false)
  },
)

test.if(windows)('Devin refuses user scope with --home on Windows', () => {
  const { root, run, snapshot, calls } = workspace()
  const home = join(root, 'selected')
  mkdirSync(home)
  const flags = [...userScope, '--home', home]
  expect(run(['init', ...flags]).code).toBe(0)
  const before = snapshot()

  const result = run(addWith(...flags))
  expect(result.code).toBe(2)

  expect(result.err).toContain(
    'Atlas does not manage Devin in user scope with --home on Windows.',
  )

  expect(snapshot()).toEqual(before)
  expect(calls()).toEqual([])
})

test('Devin user scope follows a config folder linked to a folder with another name', () => {
  const { root, home, run } = workspace()
  expect(run(['init', ...userScope]).code).toBe(0)

  const base = join(root, 'config-base')
  const target = join(root, 'real-settings')
  mkdirSync(base)
  mkdirSync(target)
  symlinkSync(target, join(base, 'devin'), windows ? 'junction' : 'dir')
  const env = { [configVariable]: base }

  const added = run(addWith(...userScope), env)
  expect(added.err).toBe('')
  expect(added.code).toBe(0)

  expect(json(join(target, 'mcp_config.json')).mcpServers.tools).toEqual({
    command: 'node',
    args: ['tools.js'],
    transport: 'stdio',
  })

  expect(existsSync(join(root, 'devin'))).toBe(false)
  expect(existsSync(join(home, '.config', 'devin'))).toBe(false)
  expect(run(['mcp', 'remove', 'tools', ...userScope], env).code).toBe(0)
  expect(json(join(target, 'mcp_config.json')).mcpServers).toEqual({})
})

test('Devin refuses repeated names and a repeated mcpServers key before running its CLI', () => {
  const { cwd, run, calls } = workspace()
  const file = join(cwd, '.devin', 'mcp_config.json')
  mkdirSync(dirname(file), { recursive: true })
  expect(run(addWith()).code).toBe(0)

  for (const text of [
    `{
  "mcpServers": {
    "tools": { "command": "node", "args": ["tools.js"], "transport": "stdio" },
    "tools": { "command": "mine", "transport": "stdio" },
  },
}
`,
    '{ "mcpServers": { "tools": { "command": "node", "args": ["tools.js"], "transport": "stdio" } }, "mcpServers": {} }\n',
  ]) {
    writeFileSync(file, text)

    for (const args of [
      ['sync', '--check'],
      ['mcp', 'remove', 'tools'],
    ]) {
      const result = run(args)
      expect(result.code).toBe(1)
      expect(result.err).toContain('appears more than once')
      expect(result.err).toContain(portablePath(file))
    }

    expect(read(file)).toBe(text)
  }

  expect(calls()).toEqual([
    ['mcp', 'add', '-s', 'project', 'tools', '--', 'node', 'tools.js'],
  ])
})

test('Devin warns only about entries Atlas manages', () => {
  const { cwd, run } = workspace()
  const folder = join(cwd, '.devin')
  mkdirSync(folder)

  writeFileSync(
    join(folder, 'mcp_config.local.json'),
    '{ "mcpServers": { "tools": { "command": "local" } } }\n',
  )

  // Devin is a skipped default host for a selection with references.
  const skipped = run([
    'mcp',
    'add',
    'tools',
    '--env',
    'TOOLS_TOKEN',
    ...command,
  ])

  expect(skipped.code).toBe(0)
  expect(skipped.out + skipped.err).toContain('devin')
  expect(skipped.out + skipped.err).not.toContain('Devin reads')
  expect(run(['mcp', 'remove', 'tools']).code).toBe(0)

  // The CLI fails, so the entry is not in place and gets no warning.
  const failed = run(addWith(), { ATLAS_TEST_MCP_STOP: 'add' })
  expect(failed.code).toBe(1)
  expect(failed.err).toContain('MCP tools (devin)')
  expect(failed.out + failed.err).not.toContain('Devin reads')

  const added = run(addWith())
  expect(added.err).toContain('Devin reads mcpServers.tools')
  const removed = run(['mcp', 'remove', 'tools'])
  expect(removed.code).toBe(0)
  expect(removed.out + removed.err).not.toContain('Devin reads')
})

test('Devin keeps a remote entry and warns about the local override file', () => {
  const { cwd, run, calls } = workspace()
  const folder = join(cwd, '.devin')
  const file = join(folder, 'mcp_config.json')
  mkdirSync(folder)

  // Devin's native remote entry format is { url, transport }.
  const remote = {
    url: 'https://mcp.example.com/mcp',
    transport: 'streamable-http',
  }

  writeFileSync(file, JSON.stringify({ mcpServers: { remote } }) + '\n')

  writeFileSync(
    join(folder, 'mcp_config.local.json'),
    '{ "mcpServers": { "tools": { "command": "local" } } }\n',
  )

  const warning =
    'Devin reads mcpServers.tools in .devin/mcp_config.local.json instead of the entry Atlas manages.'

  const added = run(addWith())
  expect(added.code).toBe(0)
  expect(added.err).toContain(`MCP tools (devin)  Warning. ${warning}`)
  expect(run(['sync', '--check']).err).toContain(warning)

  expect(run(['mcp', 'list']).out + run(['mcp', 'list']).err).toContain(warning)

  const doctor = JSON.parse(run(['doctor', '--json']).out)

  expect(doctor).toContainEqual(
    expect.objectContaining({
      level: 'warn',
      message: expect.stringContaining(warning),
    }),
  )

  expect(run([...addWith().slice(0, -1), 'next.js']).code).toBe(0)
  expect(json(file).mcpServers.remote).toEqual(remote)
  expect(run(['mcp', 'remove', 'tools']).code).toBe(0)
  expect(json(file).mcpServers).toEqual({ remote })
  expect(calls()).toHaveLength(3)
})
