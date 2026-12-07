import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { json, save, mcpFixtures } from '../support/mcp-management.ts'

const workspace = mcpFixtures()

const unavailable = { PATH: '' }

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

test('reports a missing CLI without writing', () => {
  const { run, calls, snapshot } = workspace()
  const before = snapshot()
  const missing = run(add, unavailable)
  expect(missing.code).toBe(1)
  expect(missing.err).toContain('Host unavailable.')
  expect(snapshot()).toEqual(before)
  expect(calls()).toEqual([])
})

test('doctor JSON reports unavailable and unsupported MCP hosts', () => {
  const { run, manifest, snapshot, calls } = workspace()

  save(manifest, {
    ...json(manifest),
    schema: 3,
    mcp: {
      servers: { tools: { command: 'node', hosts: ['claude', 'goose'] } },
    },
  })

  const before = snapshot()
  const diagnostics = run(['doctor', '--json'], unavailable)
  expect(diagnostics.code).toBe(1)

  expect(JSON.parse(diagnostics.out)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        level: 'fail',
        message: expect.stringContaining(
          'MCP tools (claude). Host unavailable.',
        ),
      }),
      expect.objectContaining({
        level: 'fail',
        message: expect.stringContaining(
          'MCP tools (goose). Unsupported host or scope.',
        ),
      }),
    ]),
  )

  expect(snapshot()).toEqual(before)
  expect(calls()).toEqual([])
})

test.each([
  {
    scope: 'project',
    unsupported: 'codex',
    includeAll: false,
    reason: 'Atlas manages Codex MCP servers only in user scope',
  },
  {
    scope: 'project',
    unsupported: 'goose',
    includeAll: true,
    reason: 'Goose reads extensions only from its user config.yaml.',
  },
  {
    scope: 'project',
    unsupported: 'cline',
    includeAll: false,
    reason: 'Cline CLI stores MCP servers in user scope.',
  },
])(
  'rejects $unsupported in $scope scope before writing (all: $includeAll)',
  ({ scope, unsupported, includeAll, reason }) => {
    const { run, calls, snapshot } = workspace()
    const flags = ['--scope', scope]

    const before = snapshot()

    const result = run([
      'mcp',
      'add',
      'tools',
      ...flags,
      ...(includeAll ? ['--host', 'all'] : []),
      '--host',
      unsupported,
      '--host',
      'claude',
      '--',
      'node',
    ])

    expect(result.code).toBe(2)

    expect(result.err).toContain(reason)

    expect(snapshot()).toEqual(before)
    expect(calls()).toEqual([])
  },
)

test.each([
  {
    scope: 'project',
    hosts: [
      'claude',
      'opencode',
      'antigravity',
      'gemini',
      'cursor',
      'zed',
      'junie',
      'devin',
      'amp',
      'kiro',
      'factory',
      'muse',
    ],
    cliCalls: 2,
  },
  {
    scope: 'user',
    hosts: [
      'codex',
      'claude',
      'opencode',
      'antigravity',
      'gemini',
      'cursor',
      'copilot',
      'zed',
      'junie',
      'devin',
      'amp',
      'kiro',
      'goose',
      'factory',
      'cline',
      'muse',
    ],
    cliCalls: 7,
  },
])(
  'selects all MCP management hosts in $scope scope with --host all',
  ({ scope, hosts, cliCalls }) => {
    const { home, manifest, run, calls } = workspace()
    const flags = ['--scope', scope]
    const user = scope === 'user'

    if (user) expect(run(['init', ...flags]).code).toBe(0)

    const path = user ? join(home, '.atlas', 'atlas.json') : manifest
    save(path, { ...json(path), hosts: ['claude'] })

    const result = run([
      'mcp',
      'add',
      'tools',
      ...flags,
      '--host',
      'all',
      '--',
      'node',
    ])

    expect(result.code).toBe(0)
    expect(result.err).toBe('')
    expect(json(path).mcp.servers.tools).toEqual({ command: 'node', hosts })
    expect(calls()).toHaveLength(cliCalls)
    expect(run(['sync', ...flags, '--check']).code).toBe(0)
  },
)

test('keeps MCP help notes scoped to each action', () => {
  const { run } = workspace()
  const addNote = 'Pass the stdio command and each argument after --.'

  const manageNote =
    'Run project management commands in the Atlas project root.'

  const serveNote =
    'Start atlas mcp serve in the Atlas project or one of its subdirectories.'

  const toolsNote = 'The server exposes explain, rules, doctor and propose_rule'

  for (const [action, expected] of [
    ['add', [addNote, manageNote]],
    ['remove', [manageNote]],
    ['list', [manageNote]],
    ['serve', [serveNote, toolsNote]],
  ] as const) {
    const result = run(['mcp', action, '--help'])

    expect(result.code).toBe(0)

    expect(
      [addNote, manageNote, serveNote, toolsNote].filter((note) =>
        result.out.includes(note),
      ),
    ).toEqual([...expected])
  }
})

test('a failed host write leaves its selection for a retry and claims no entry', () => {
  const { run, config, installs, manifest, calls } = workspace()
  const failed = run(add, { ATLAS_TEST_MCP_STOP: 'add' })
  expect(failed.code).toBe(1)
  expect(failed.err).toContain('Host failed. Claude Code CLI failed.')
  expect(failed.err).toContain('host rejected \\u009b\\u202e the write')
  expect(failed.err).not.toContain('discard this line')
  expect(existsSync(config)).toBe(false)
  expect(existsSync(installs)).toBe(false)
  expect(json(manifest).schema).toBe(3)
  expect(run(['sync']).code).toBe(0)
  expect(calls().map((argv) => argv[1])).toEqual(['add', 'add'])
})

test('previews add and remove without changing the project or home', () => {
  const { run, calls, snapshot } = workspace()
  const beforeAdd = snapshot()

  const preview = run([
    'mcp',
    'add',
    'tools',
    '--host',
    'claude',
    '--dry-run',
    '--',
    'node',
  ])

  expect(preview.code).toBe(0)
  expect(preview.out).toContain('Would select tools')
  expect(preview.out).toContain('atlas mcp add would install it.')
  expect(snapshot()).toEqual(beforeAdd)
  expect(calls()).toEqual([])

  expect(run(add).code).toBe(0)
  const beforeRemove = snapshot()
  const removePreview = run([...remove, '--dry-run'])
  expect(removePreview.out).toContain('Would deselect tools')
  expect(removePreview.out).toContain('atlas mcp remove would remove it.')
  expect(snapshot()).toEqual(beforeRemove)
  expect(calls().map((argv) => argv[1])).toEqual(['add'])
})

test('uses the selected home and its profile hosts for a user selection', () => {
  const { cwd, home, run, calls, installHomeCli } = workspace()
  const override = join(home, 'override')
  mkdirSync(override)
  const scope = ['--scope', 'user', '--home', override]
  const bin = installHomeCli(override)
  const config = join(override, '.claude.json')
  const manifest = join(override, '.atlas', 'atlas.json')

  expect(run(['init', ...scope]).code).toBe(0)
  save(manifest, { ...json(manifest), hosts: ['claude'] })

  const result = run(['mcp', 'add', 'tools', ...scope, '--', 'node', '-v'], {
    PATH: bin,
    CLAUDE_CONFIG_DIR: join(home, 'unselected'),
  })

  expect(result.code).toBe(0)

  expect(json(manifest).mcp.servers.tools).toEqual({
    command: 'node',
    args: ['-v'],
  })

  expect(json(config).mcpServers.tools.args).toEqual(['-v'])
  expect(existsSync(join(cwd, '.mcp.json'))).toBe(false)
  expect(existsSync(join(home, '.claude.json'))).toBe(false)
  expect(run(['mcp', 'remove', 'tools', ...scope], { PATH: bin }).code).toBe(0)
  expect(json(config).mcpServers).toEqual({})

  expect(calls().map((argv) => argv.slice(1, 4))).toEqual([
    ['add', '-s', 'user'],
    ['remove', '-s', 'user'],
  ])
})

test.each(['add', 'remove', 'list'] as const)(
  'rejects --home in project scope for mcp %s',
  (action) => {
    const { home, run, snapshot } = workspace()
    const before = snapshot()
    const common = ['--home', home]
    const args = action === 'list' ? common : ['tools', ...common]

    if (action === 'add') args.push('--', 'node')

    const result = run(['mcp', action, ...args])
    expect(result.code).toBe(2)

    const message =
      '--home requires --scope user except with atlas hosts, atlas mcp serve, atlas source update or atlas source remove.'

    expect(result.err).toContain(message)
    expect(run(['sync', ...common]).err).toContain(message)
    expect(run(['doctor', ...common]).err).toContain(message)
    expect(snapshot()).toEqual(before)
  },
)

test('list escapes terminal controls and keeps exact JSON values', () => {
  const { manifest, run } = workspace()
  const command = 'node\u009b'
  const args = ['name\u202e']
  const selection = { command, args, hosts: ['claude'] }

  save(manifest, {
    ...json(manifest),
    schema: 3,
    mcp: { servers: { tools: selection } },
  })

  const human = run(['mcp', 'list'])
  expect(human.out).toContain('node\\u009b')
  expect(human.out).toContain('name\\u202e')
  expect(human.out).not.toContain('\u009b')
  expect(human.out).not.toContain('\u202e')

  expect(JSON.parse(run(['mcp', 'list', '--json']).out)).toEqual([
    { name: 'tools', ...selection, env: [] },
  ])
})

test('a host command is stopped at the injected timeout and can retry', () => {
  const { home, run, config, installs, calls } = workspace()
  const preload = join(home, 'mcp-timeout.ts')

  writeFileSync(
    preload,
    `
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    AbortSignal.timeout = (ms) => timeout(ms === 10_000 ? 1_500 : ms)
  `,
  )

  const timedOut = run(add, { ATLAS_TEST_MCP_HANG: 'add' }, preload)
  expect(timedOut.code).toBe(1)
  expect(timedOut.err).toContain('Host failed. Claude Code CLI timed out.')
  expect(timedOut.err).toContain('Waiting for the host to respond.')
  expect(existsSync(config)).toBe(false)
  expect(existsSync(installs)).toBe(false)
  expect(run(['sync']).code).toBe(0)
  expect(calls().map((argv) => argv[1])).toEqual(['add', 'add'])
})
