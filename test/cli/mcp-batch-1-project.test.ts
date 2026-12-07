import { existsSync } from 'node:fs'
import { expect, test } from 'bun:test'
import { json, mcpFixtures, read, save } from '../support/mcp-management.ts'

const workspace = mcpFixtures()

test.each([
  ['claude', 'muse'],
  ['muse', 'claude'],
])(
  'shares the Atlas project writer for %s and %s without the Claude CLI',
  (first, second) => {
    const { run, config, manifest, installs, calls } = workspace()
    const env = { PATH: '' }

    expect(
      run(
        [
          'mcp',
          'add',
          'tools',
          '--host',
          first,
          '--host',
          second,
          '--',
          'node',
        ],
        env,
      ).code,
    ).toBe(0)

    const before = read(config)

    expect(json(config).mcpServers).toEqual({
      tools: { type: 'stdio', command: 'node', args: [], env: {} },
    })

    expect(json(installs).installs).toEqual([
      expect.objectContaining({ host: 'muse' }),
    ])

    const content = json(manifest)
    content.mcp.servers.tools.hosts = ['copilot']
    save(manifest, content)
    run(['sync'], env)
    expect(read(config)).toBe(before)
    expect(run(['mcp', 'remove', 'tools'], env).code).toBe(0)
    expect(json(config).mcpServers).toEqual({})
    expect(calls()).toEqual([])
  },
)

test('removes a shared Claude and Muse project entry after the Claude CLI disappears', () => {
  const { run, config, installs, calls } = workspace()

  expect(
    run([
      'mcp',
      'add',
      'tools',
      '--host',
      'claude',
      '--host',
      'muse',
      '--',
      'node',
    ]).code,
  ).toBe(0)

  expect(json(installs).installs).toEqual([
    expect.objectContaining({ host: 'claude' }),
  ])

  expect(run(['mcp', 'remove', 'tools'], { PATH: '' }).code).toBe(0)
  expect(json(config).mcpServers).toEqual({})
  expect(json(installs).installs).toEqual([])
  expect(calls()).toEqual([])
})

test.each([
  { name: 'selected', hosts: ['claude', 'muse'] },
  { name: 'default', hosts: undefined },
])(
  'sync retires a shared project entry for $name hosts without the Claude CLI',
  ({ hosts }) => {
    const { run, config, manifest, installs, calls } = workspace()
    save(manifest, { ...json(manifest), hosts })

    expect(
      run([
        'mcp',
        'add',
        'tools',
        '--host',
        'claude',
        '--host',
        'muse',
        '--',
        'node',
      ]).code,
    ).toBe(0)

    expect(json(installs).installs).toEqual([
      expect.objectContaining({ host: 'claude' }),
    ])

    save(manifest, { ...json(manifest), mcp: undefined })
    const retired = run(['sync'], { PATH: '' })

    expect(retired.code).toBe(0)
    expect(retired.out).toContain('MCP tools (claude)  .mcp.json  Removed.')
    expect(json(config).mcpServers).toEqual({})
    expect(json(installs).installs).toEqual([])
    expect(calls()).toEqual([])
  },
)

test.each([
  { name: 'without', env: { PATH: '' } },
  { name: 'with', env: undefined },
])(
  'moving a shared Claude and Muse entry to another host retires it $name the Claude CLI',
  ({ env }) => {
    const { run, config, installs, calls } = workspace()

    expect(
      run([
        'mcp',
        'add',
        'tools',
        '--host',
        'claude',
        '--host',
        'muse',
        '--',
        'node',
      ]).code,
    ).toBe(0)

    const moved = run(
      ['mcp', 'add', 'tools', '--host', 'factory', '--', 'node'],
      env,
    )

    expect(moved.code).toBe(0)
    expect(moved.out).toContain('MCP tools (claude)  .mcp.json  Removed.')
    expect(json(config).mcpServers).toEqual({})

    expect(json(installs).installs).toEqual([
      expect.objectContaining({ host: 'factory' }),
    ])

    expect(calls()).toEqual([])
  },
)

test('Claude and Muse recognize the shared stdio defaults in existing entries', () => {
  const { config, installs, run, calls } = workspace()
  const existing = { mcpServers: { tools: { command: 'node' } } }
  save(config, existing)

  expect(
    run([
      'mcp',
      'add',
      'tools',
      '--host',
      'claude',
      '--host',
      'muse',
      '--',
      'node',
    ]).code,
  ).toBe(0)

  expect(existsSync(installs)).toBe(false)
  expect(json(config)).toEqual(existing)
  expect(calls()).toEqual([])
})
