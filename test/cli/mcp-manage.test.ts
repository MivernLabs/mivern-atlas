import { rmSync } from 'node:fs'
import { expect, test } from 'bun:test'
import { type DiagnosticJson } from '../../src/project/index.ts'
import { json, read, save, mcpFixtures } from '../support/mcp-management.ts'

const workspace = mcpFixtures()

const add = [
  'mcp',
  'add',
  'tools',
  '--host',
  'claude',
  '--',
  'node',
  'tools.js',
]

const remove = ['mcp', 'remove', 'tools']

test('adds through Claude, keeps argv and env references, and returns to schema 2 on removal', () => {
  const { config, installs, manifest, run, calls } = workspace()
  const before = json(manifest)
  const args = ['a b', '--scope', 'inside', '', '--', '$* & | < > %TEST%']

  const result = run([
    'mcp',
    'add',
    'tools',
    '--host',
    'claude',
    '--env',
    'TOOLS_TOKEN',
    '--env',
    'OPTIONAL',
    '--',
    'node',
    ...args,
  ])

  expect(result.code).toBe(0)
  expect(result.out).toContain('Installed.')

  expect(json(manifest)).toEqual({
    ...before,
    schema: 3,
    mcp: {
      servers: {
        tools: {
          command: 'node',
          args,
          hosts: ['claude'],
          env: ['TOOLS_TOKEN', 'OPTIONAL'],
        },
      },
    },
  })

  expect(json(config).mcpServers.tools).toEqual({
    type: 'stdio',
    command: 'node',
    args,
    env: { TOOLS_TOKEN: '${TOOLS_TOKEN}', OPTIONAL: '${OPTIONAL}' },
  })

  expect(json(installs).installs).toEqual([
    expect.objectContaining({
      host: 'claude',
      scope: 'project',
      file: config,
      name: 'tools',
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    }),
  ])

  expect(read(installs)).not.toContain('test-secret-value')
  expect(read(manifest)).not.toContain('test-secret-value')
  expect(read(config)).not.toContain('test-secret-value')
  expect(run(['mcp', 'list']).out).toContain('OPTIONAL')

  expect(JSON.parse(run(['mcp', 'list', '--json']).out)).toEqual([
    {
      name: 'tools',
      command: 'node',
      args,
      env: ['TOOLS_TOKEN', 'OPTIONAL'],
      hosts: ['claude'],
    },
  ])

  const configured = json(config)

  save(config, {
    mcpServers: {
      tools: {
        env: configured.mcpServers.tools.env,
        args,
        command: 'node',
        type: 'stdio',
      },
    },
  })

  expect(run(['sync', '--check']).code).toBe(0)
  expect(calls().map((argv) => argv[1])).toEqual(['add'])

  expect(run(remove).code).toBe(0)
  expect(json(manifest)).toEqual(before)
  expect(json(config).mcpServers).toEqual({})
  expect(json(installs).installs).toEqual([])
  expect(calls().map((argv) => argv[1])).toEqual(['add', 'remove'])
})

test('sync replaces changed owned entries, reinstalls missing entries and forgets retired missing entries', () => {
  const { config, installs, manifest, run, calls } = workspace()
  expect(run(add).code).toBe(0)
  const selected = json(manifest)
  selected.mcp.servers.tools.args = ['new.js']
  save(manifest, selected)

  const diff = run(['sync', '--diff', '--json'])
  expect(diff.code).toBe(0)

  expect(JSON.parse(diff.out)).toMatchObject({
    status: 'pending',
    mcp: [{ status: 'replace' }],
  })

  expect(run(['sync']).code).toBe(0)
  expect(calls().map((argv) => argv[1])).toEqual(['add', 'remove', 'add'])
  expect(json(config).mcpServers.tools.args).toEqual(['new.js'])

  rmSync(config)
  const check = run(['sync', '--check'])
  expect(check.code).toBe(3)
  expect(check.out).toContain('Missing entry.')
  const doctor = run(['doctor', '--json'])
  expect(doctor.code).toBe(1)

  expect(JSON.parse(doctor.out)).toContainEqual(
    expect.objectContaining({
      file: '.mcp.json',
      level: 'fail',
      message: expect.stringContaining('MCP tools (claude). Missing entry.'),
    }),
  )

  expect(run(['sync']).code).toBe(0)
  expect(json(config).mcpServers.tools.args).toEqual(['new.js'])

  expect(calls().map((argv) => argv[1])).toEqual([
    'add',
    'remove',
    'add',
    'add',
  ])

  rmSync(config)
  delete selected.mcp
  selected.schema = 2
  save(manifest, selected)
  expect(run(['sync']).out).toContain('Dropped the install record')
  expect(json(installs).installs).toEqual([])

  expect(calls().map((argv) => argv[1])).toEqual([
    'add',
    'remove',
    'add',
    'add',
  ])
})

test('refuses conflicting and edited entries without changing the project or home', () => {
  const { config, installs, run, calls, snapshot } = workspace()
  save(config, { mcpServers: { tools: { command: 'manual' } } })
  const beforeConflict = snapshot()
  const conflict = run(add)
  expect(conflict.code).toBe(1)
  expect(conflict.err).toContain('Conflict.')
  expect(conflict.err).toContain('.mcp.json')
  expect(snapshot()).toEqual(beforeConflict)
  expect(calls()).toEqual([])

  rmSync(config)
  expect(run(add).code).toBe(0)
  const current = json(config)
  current.mcpServers.tools.command = 'edited'
  save(config, current)
  const beforeEdit = snapshot()

  for (const action of [add, ['sync', '--check']]) {
    const result = run(action)
    expect(result.code).toBe(1)
    expect(result.err).toContain('Edited entry.')
    expect(snapshot()).toEqual(beforeEdit)
  }

  const rows: DiagnosticJson[] = JSON.parse(run(['doctor', '--json']).out)

  expect(rows).toContainEqual(
    expect.objectContaining({
      file: '.mcp.json',
      message: expect.stringContaining('Edited entry.'),
    }),
  )

  const contents = read(config)
  const removed = run(remove)
  expect(removed.code).toBe(0)
  expect(removed.out).toContain('Left the edited entry in place')
  expect(read(config)).toBe(contents)
  expect(json(installs).installs).toEqual([])
  expect(calls().map((argv) => argv[1])).toEqual(['add'])
})

test('keeps an owned project entry while Copilot still selects it', () => {
  const { config, installs, manifest, run, calls } = workspace()
  expect(run(add).code).toBe(0)
  const selected = json(manifest)
  selected.mcp.servers.tools.hosts = ['copilot']
  save(manifest, selected)

  const sync = run(['sync'])
  expect(sync.code).toBe(1)
  expect(sync.err).toContain('Unsupported host or scope.')
  expect(sync.out).toContain('another selected host reads the file')
  expect(json(config).mcpServers.tools.command).toBe('node')
  expect(json(installs).installs).toHaveLength(1)
  expect(calls().map((argv) => argv[1])).toEqual(['add'])

  const edit = [
    'mcp',
    'add',
    'tools',
    '--host',
    'claude',
    '--host',
    'copilot',
    '--',
    'node',
    'new.js',
  ]

  const replacement = run(edit)
  expect(replacement.code).toBe(1)
  expect(replacement.err).toContain('Unsupported host or scope.')
  expect(replacement.out).toContain('Updated.')
  expect(json(config).mcpServers.tools.args).toEqual(['new.js'])
  expect(calls().map((argv) => argv[1])).toEqual(['add', 'remove', 'add'])

  expect(run(remove).code).toBe(0)
  expect(json(config).mcpServers).toEqual({})

  expect(calls().map((argv) => argv[1])).toEqual([
    'add',
    'remove',
    'add',
    'remove',
  ])
})

test('does not accept a copied install record as local proof', () => {
  const { config, installs, run, calls } = workspace()
  expect(run(add).code).toBe(0)
  const ledger = json(installs)
  ledger.machine = 'a'.repeat(64)
  save(installs, ledger)

  const before = read(config)
  const sync = run(['sync', '--check'])
  expect(sync.code).toBe(0)
  expect(sync.out).toContain('no local ownership record')
  expect(run(remove).code).toBe(0)
  expect(read(config)).toBe(before)
  expect(calls().map((argv) => argv[1])).toEqual(['add'])
})
