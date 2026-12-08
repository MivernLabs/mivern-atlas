import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { json, mcpFixtures, read, save } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const userScope = ['--scope', 'user']

for (const host of ['codex', 'gemini'] as const) {
  test(`rejecting ${host} environment references preserves the installed selection`, () => {
    const { home, run, calls, snapshot } = workspace()
    expect(run(['init', ...userScope]).code).toBe(0)
    const add = ['mcp', 'add', 'tools', ...userScope, '--host', host]

    expect(
      run([...add, '--host', 'claude', '--', 'node', 'tools.js']).code,
    ).toBe(0)

    const before = snapshot()

    const result = run([
      ...add,
      '--env',
      'TOOLS_TOKEN',
      '--',
      'node',
      'tools.js',
    ])

    expect(result.code).toBe(1)
    expect(result.err).toContain('Unsupported host or scope.')
    expect(result.out).not.toContain('another selected host')
    expect(result.out).not.toContain('would remove')

    expect(
      json(join(home, '.atlas', 'atlas.json')).mcp.servers.tools.hosts,
    ).toEqual([host, 'claude'])

    expect(snapshot()).toEqual(before)
    expect(calls()).toHaveLength(2)
  })
}

test('Codex installs a server named constructor and reads it as its own entry', () => {
  const { home, run, calls } = workspace()
  expect(run(['init', ...userScope]).code).toBe(0)

  const add = [
    'mcp',
    'add',
    'constructor',
    ...userScope,
    '--host',
    'codex',
    '--',
    'node',
  ]

  expect(run(add).code).toBe(0)
  expect(read(join(home, '.codex', 'config.toml'))).toContain('constructor')
  expect(run(['sync', '--check', ...userScope]).code).toBe(0)
  expect(calls()).toHaveLength(1)
})

test('Copilot allows writes beside fields its CLI preserves', () => {
  const { home, run, calls } = workspace()
  expect(run(['init', ...userScope]).code).toBe(0)
  const file = join(home, '.copilot', 'mcp-config.json')
  mkdirSync(dirname(file), { recursive: true })

  const settings = {
    mcpServers: {
      manual: {
        type: 'local',
        command: 'node',
        cwd: '.',
        filterMapping: { probe: 'filter' },
        deferTools: true,
        displayName: 'Fixture',
        disabled: true,
      },
      remote: {
        type: 'http',
        url: 'http://example.test',
        auth: 'oauth',
        oauthClientId: 'fixture',
        oauthScopes: ['read'],
        oauthPublicClient: true,
      },
    },
  }

  save(file, settings)

  const result = run([
    'mcp',
    'add',
    'tools',
    ...userScope,
    '--host',
    'copilot',
    '--',
    'node',
  ])

  expect(result.code).toBe(0)
  expect(json(file)).toMatchObject(settings)
  expect(calls()).toHaveLength(1)
})

test('an unavailable default host still reports conflicts and edited entries', () => {
  const { config, manifest, run, calls } = workspace()
  const next = json(manifest)

  save(manifest, {
    ...next,
    schema: 3,
    hosts: ['claude', 'gemini'],
    mcp: { servers: { tools: { command: 'node' } } },
  })

  save(config, { mcpServers: { tools: { command: 'manual' } } })
  const unavailable = { PATH: '' }
  const conflict = run(['sync', '--check'], unavailable)
  expect(conflict.code).toBe(1)
  expect(conflict.err).toContain('MCP tools (claude)')
  expect(conflict.err).toContain('Conflict.')
  expect(calls()).toEqual([])

  save(config, { mcpServers: {} })
  expect(run(['sync']).code).toBe(0)
  const settings = json(config)
  settings.mcpServers.tools.command = 'edited'
  save(config, settings)
  const edited = run(['sync', '--check'], unavailable)
  expect(edited.code).toBe(1)
  expect(edited.err).toContain('MCP tools (claude)')
  expect(edited.err).toContain('Edited entry.')
  expect(json(config)).toEqual(settings)
  expect(calls()).toHaveLength(2)
})

test('unavailable default removals remember legacy records and resume when hosts return', () => {
  const { config, installs, manifest, run, calls } = workspace()
  save(manifest, { ...json(manifest), hosts: ['claude', 'gemini'] })
  expect(run(['mcp', 'add', 'tools', '--', 'node']).code).toBe(0)
  const original = json(installs)

  const legacy = structuredClone(original)

  for (const entry of legacy.installs as { defaultHost?: true }[])
    delete entry.defaultHost

  save(installs, legacy)
  const unavailable = { PATH: '' }

  const replaced = run(
    ['mcp', 'add', 'tools', '--', 'node', 'updated.js'],
    unavailable,
  )

  expect(replaced.code).toBe(0)
  expect(replaced.out).toContain('Claude Code CLI is unavailable.')
  expect(json(config).mcpServers.tools.args).toEqual([])

  const preview = run(['mcp', 'remove', 'tools', '--dry-run'], unavailable)
  expect(preview.code).toBe(0)
  expect(json(installs)).toEqual(legacy)

  const removed = run(['mcp', 'remove', 'tools'], unavailable)
  expect(removed.code).toBe(0)
  expect(removed.out).toContain('Claude Code CLI is unavailable.')
  expect(json(manifest).mcp).toBeUndefined()
  expect(json(installs)).toEqual(original)

  for (const command of [['sync', '--check'], ['sync']]) {
    const skipped = run(command, unavailable)
    expect(skipped.code).toBe(0)
    expect(skipped.out).toContain('Claude Code CLI is unavailable.')
    expect(skipped.out).toContain('Gemini CLI is unavailable.')
    expect(json(installs)).toEqual(original)
  }

  expect(run(['sync']).code).toBe(0)
  expect(json(config).mcpServers).toEqual({})
  expect(json(installs).installs).toEqual([])

  expect(calls().map((argv) => argv[1])).toEqual([
    'add',
    'add',
    'remove',
    'remove',
  ])
})

test('Copilot reports unsupported fields for each transport before a write', () => {
  const { home, run, calls, snapshot } = workspace()
  expect(run(['init', ...userScope]).code).toBe(0)
  const file = join(home, '.copilot', 'mcp-config.json')
  mkdirSync(dirname(file), { recursive: true })

  const local = {
    command: 'node',
    headers: { 'X-Probe': 'fixture' },
    oauthClientId: 'fixture',
    oauthPublicClient: true,
    oauthScopes: ['read'],
    url: 'http://example.test',
  }

  const remote = {
    url: 'http://example.test',
    args: ['--stdio'],
    command: 'node',
    cwd: '.',
    env: { PROBE: 'fixture' },
  }

  save(file, {
    mcpServers: {
      local: { type: 'local', ...local },
      stdio: { type: 'stdio', ...local },
      http: { type: 'http', ...remote },
      sse: { type: 'sse', ...remote },
    },
  })

  const before = snapshot()

  const result = run([
    'mcp',
    'add',
    'tools',
    ...userScope,
    '--host',
    'copilot',
    '--dry-run',
    '--',
    'node',
  ])

  expect(result.code).toBe(1)

  for (const name of ['local', 'stdio'])
    expect(result.err).toContain(
      `"${name}" (headers, oauthClientId, oauthPublicClient, oauthScopes, url)`,
    )

  for (const name of ['http', 'sse'])
    expect(result.err).toContain(`"${name}" (args, command, cwd, env)`)

  expect(snapshot()).toEqual(before)
  expect(calls()).toEqual([])
})

test('Copilot infers untyped transports and preserves unknown types', () => {
  const { home, run, calls } = workspace()
  expect(run(['init', ...userScope]).code).toBe(0)
  const file = join(home, '.copilot', 'mcp-config.json')
  mkdirSync(dirname(file), { recursive: true })

  const siblings = {
    local: {
      command: 'node',
      args: ['fixture.js'],
      cwd: '.',
      env: { TEST: 'fixture' },
    },
    http: { url: 'http://example.test', headers: { 'X-Test': 'fixture' } },
    unknown: {
      type: 'remote',
      url: 'http://example.test',
      description: 'unrecognized transport',
    },
  }

  save(file, { mcpServers: siblings })

  const add = [
    'mcp',
    'add',
    'tools',
    ...userScope,
    '--host',
    'copilot',
    '--',
    'node',
  ]

  const added = run(add)
  expect(added.code).toBe(0)
  expect(json(file).mcpServers).toMatchObject(siblings)
  expect(calls()).toHaveLength(1)

  const saved = json(file)
  saved.mcpServers.mixed = { ...siblings.local, ...siblings.http }
  save(file, saved)
  const before = read(file)
  const rejected = run([...add.slice(0, -1), 'other-command'])
  expect(rejected.code).toBe(1)
  expect(rejected.err).toContain('"mixed" (url, headers)')
  expect(read(file)).toBe(before)
  expect(calls()).toHaveLength(1)
})
