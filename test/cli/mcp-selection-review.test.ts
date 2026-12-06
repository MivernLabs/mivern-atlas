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
