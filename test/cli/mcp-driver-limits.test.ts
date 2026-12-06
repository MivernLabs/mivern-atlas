import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { expect, test } from 'bun:test'
import { json, mcpFixtures, read, save } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const userScope = ['--scope', 'user']
const serverArgs = ['--scope', 'inside', '--help', '', '--', 'with spaces']

test('reports the Codex env and Copilot project limits without invoking either CLI', () => {
  const { run, calls } = workspace()
  expect(run(['init', ...userScope]).code).toBe(0)

  const codex = run([
    'mcp',
    'add',
    'tools',
    ...userScope,
    '--host',
    'codex',
    '--env',
    'TOOLS_TOKEN',
    '--',
    'node',
  ])

  expect(codex.code).toBe(1)
  expect(codex.err).toContain('Its MCP CLI stores literal environment values.')

  const copilot = run([
    'mcp',
    'add',
    'tools',
    '--host',
    'copilot',
    '--',
    'node',
  ])

  expect(copilot.code).toBe(1)
  expect(copilot.err).toContain('Copilot CLI reads the project .mcp.json')
  expect(calls()).toEqual([])
})

test('Gemini reports untrusted project writes and leaves the trust file alone', () => {
  const { cwd, home, run, calls } = workspace()
  const trust = join(home, '.gemini', 'trustedFolders.json')
  mkdirSync(dirname(trust), { recursive: true })
  save(trust, { [cwd]: 'DO_NOT_TRUST' })
  const decision = read(trust)

  const add = [
    'mcp',
    'add',
    'tools',
    '--host',
    'gemini',
    '--',
    'node',
    ...serverArgs,
  ]

  const untrusted = { ATLAS_TEST_MCP_UNTRUSTED: '1' }
  const refused = run(add, untrusted)
  expect(refused.code).toBe(1)
  expect(refused.err).toContain('Gemini CLI refused to write project settings.')
  expect(refused.err).toContain('/permissions')
  expect(read(trust)).toBe(decision)

  expect(run(['sync']).code).toBe(0)
  const file = join(cwd, '.gemini', 'settings.json')

  expect(json(file).mcpServers.tools).toEqual({
    command: 'node',
    args: serverArgs,
  })

  const contents = read(file)
  const removal = run(['mcp', 'remove', 'tools'], untrusted)
  expect(removal.code).toBe(1)
  expect(removal.err).toContain('/permissions')
  expect(read(file)).toBe(contents)
  expect(read(trust)).toBe(decision)
  expect(calls().map((argv) => argv[1])).toEqual(['add', 'add', 'remove'])
})

test('Codex refuses a write that would strip unknown fields from another server', () => {
  const { home, run, calls } = workspace()
  expect(run(['init', ...userScope]).code).toBe(0)
  const file = join(home, '.codex', 'config.toml')

  const add = [
    'mcp',
    'add',
    'tools',
    ...userScope,
    '--host',
    'codex',
    '--',
    'node',
  ]

  const config = `[mcp_servers.manual]
command = "manual"
future_setting = true

[mcp_servers.manual.oauth]
client_id = "probe"
future_setting = true

[mcp_servers.manual.tools.search]
approval_mode = "prompt"
future_setting = true
`

  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, config)
  const result = run(add)
  expect(result.code).toBe(1)

  expect(result.err).toContain(
    '"manual" (future_setting, oauth.future_setting, tools.search.future_setting)',
  )

  expect(read(file)).toBe(config)
  expect(calls()).toEqual([])
})

test('Copilot refuses to remove an owned entry when the CLI would strip a field from another server', () => {
  const { home, run, calls } = workspace()
  const file = join(home, '.copilot', 'mcp-config.json')
  expect(run(['init', ...userScope]).code).toBe(0)

  expect(
    run([
      'mcp',
      'add',
      'tools',
      ...userScope,
      '--host',
      'copilot',
      '--',
      'node',
    ]).code,
  ).toBe(0)

  const settings = json(file)

  settings.mcpServers.manual = {
    type: 'local',
    command: 'manual',
    future_setting: true,
    enabled: true,
    oauth: {},
  }

  save(file, settings)
  const before = read(file)
  const remove = run(['mcp', 'remove', 'tools', ...userScope])
  expect(remove.code).toBe(1)
  expect(remove.err).toContain('"manual" (future_setting, enabled, oauth)')
  expect(read(file)).toBe(before)
  expect(calls().map((argv) => argv[1])).toEqual(['add'])
})

test('Gemini detects an unowned entry in settings with comments', () => {
  const { cwd, run, calls } = workspace()
  const file = join(cwd, '.gemini', 'settings.json')

  const settings = `{
    // Local settings
    "mcpServers": {
      "tools": {
        /* Preserve slashes inside strings. */
        "command": "https://example.test//keep/*this*/"
      }
    }
  }
  `

  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, settings)
  const result = run(['mcp', 'add', 'tools', '--host', 'gemini', '--', 'node'])
  expect(result.code).toBe(1)
  expect(result.err).toContain('Conflict.')
  expect(read(file)).toBe(settings)
  expect(calls()).toEqual([])
})

test.each([
  ['codex', 'CODEX_HOME', 'config.toml', '.codex/config.toml'],
  [
    'gemini',
    'GEMINI_CLI_HOME',
    '.gemini/settings.json',
    '.gemini/settings.json',
  ],
  ['copilot', 'COPILOT_HOME', 'mcp-config.json', '.copilot/mcp-config.json'],
] as const)(
  '%s uses its config override and isolates a selected home',
  (host, variable, relativeConfig, defaultConfig) => {
    const { cwd, home, root, run } = workspace()
    const custom = join(home, 'custom')
    const selected = join(root, 'selected-home')
    mkdirSync(custom)
    mkdirSync(selected)

    const patch = { [variable]: relative(cwd, custom) }
    const add = ['mcp', 'add', 'tools', '--host', host, '--', 'node']
    expect(run(['init', ...userScope], patch).code).toBe(0)

    expect(
      run([...add.slice(0, 3), ...userScope, ...add.slice(3)], patch).code,
    ).toBe(0)

    const config = join(custom, relativeConfig)
    const before = read(config)
    expect(before).toContain('tools')

    const alternate = [...userScope, '--home', selected]
    expect(run(['init', ...alternate], patch).code).toBe(0)

    expect(
      run([...add.slice(0, 3), ...alternate, ...add.slice(3)], patch).code,
    ).toBe(0)

    expect(read(join(selected, defaultConfig))).toContain('tools')
    expect(read(config)).toBe(before)
  },
)

test.each([
  ['codex', 'CODEX_HOME', '.codex'],
  ['copilot', 'COPILOT_HOME', '.copilot'],
] as const)(
  '%s leaves an ignored override out of fallback config errors',
  (host, variable, directoryName) => {
    const { root, run } = workspace()
    const selected = join(root, 'selected-home')
    const custom = join(root, 'outside-override')
    mkdirSync(selected)
    mkdirSync(custom)

    const scope = [...userScope, '--home', selected]
    expect(run(['init', ...scope]).code).toBe(0)
    const fallback = join(selected, directoryName)
    rmSync(fallback, { recursive: true, force: true })
    writeFileSync(fallback, 'a file where the host expects a directory')

    const refused = run(
      ['mcp', 'add', 'tools', ...scope, '--host', host, '--', 'node'],
      { [variable]: custom },
    )

    expect(refused.code).toBe(1)
    expect(refused.err).toContain('Cannot use')
    expect(refused.err).toContain(directoryName)
    expect(refused.err).not.toContain(variable)
  },
)
