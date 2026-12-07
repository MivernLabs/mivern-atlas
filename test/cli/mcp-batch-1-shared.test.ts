import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { expect, test } from 'bun:test'
import { portablePath } from '../../src/files/index.ts'
import { mcpManifestSchema } from '../../src/manifest/index.ts'
import { json, mcpFixtures, read, save } from '../support/mcp-management.ts'

const workspace = mcpFixtures()
const user = ['--scope', 'user']

test('Cline and Factory refuse a shared file in either host order', () => {
  const { run, home, snapshot, calls } = workspace()
  expect(run(['init', ...user]).code).toBe(0)
  const file = join(home, '.factory', 'mcp.json')
  mkdirSync(dirname(file), { recursive: true })
  save(file, { mcpServers: {} })

  expectSharedConflict(
    run,
    snapshot,
    ['cline', 'factory'],
    { CLINE_MCP_SETTINGS_PATH: file },
    { home, file },
  )

  expect(calls()).toEqual([])
})

test('Amp and Muse refuse linked settings in either order with or without the Muse CLI', () => {
  const { run, home, snapshot, calls } = workspace()
  expect(run(['init', ...user]).code).toBe(0)
  const shared = join(home, '.config', 'shared')
  mkdirSync(shared, { recursive: true })
  const file = join(shared, 'settings.json')
  save(file, { schema_version: 1, mcpServers: {}, 'amp.mcpServers': {} })
  for (const host of ['amp', 'muse'])
    symlinkSync(shared, join(home, '.config', host), 'junction')
  expectSharedConflict(run, snapshot, ['amp', 'muse'], {}, { home, file })

  expectSharedConflict(
    run,
    snapshot,
    ['amp', 'muse'],
    { PATH: '' },
    { home, file },
  )

  expect(calls()).toEqual([])
})

test('Cursor and Factory refuse different JSON parsers for the same file in either host order', () => {
  const { run, home, snapshot, calls } = workspace()
  expect(run(['init', ...user]).code).toBe(0)
  const shared = join(home, 'shared')
  mkdirSync(shared)
  const file = join(shared, 'mcp.json')
  writeFileSync(file, '{ // keep\n  "mcpServers": {}\n}\n')

  for (const path of ['.cursor', '.factory'])
    symlinkSync(shared, join(home, path), 'junction')

  expectSharedConflict(run, snapshot, ['cursor', 'factory'], {}, { home, file })
  expect(calls()).toEqual([])
})

test.skipIf(process.platform === 'win32')(
  'Kiro cannot stand in for an unavailable Muse CLI in either host order',
  () => {
    const { run, home, snapshot, calls } = workspace()
    expect(run(['init', ...user]).code).toBe(0)
    const file = join(home, '.kiro', 'settings', 'mcp.json')
    mkdirSync(dirname(file), { recursive: true })
    save(file, { schema_version: 1, mcp_servers: {} })
    const muse = join(home, '.config', 'muse', 'settings.json')
    mkdirSync(dirname(muse), { recursive: true })
    symlinkSync(file, muse)

    expectSharedConflict(
      run,
      snapshot,
      ['muse', 'kiro'],
      { PATH: '' },
      { home, file },
    )

    expect(calls()).toEqual([])
  },
)

test('different writers conflict at file level even when hosts select different server names', () => {
  const { run, home } = workspace()
  expect(run(['init', ...user]).code).toBe(0)
  const directory = join(home, '.factory')
  const file = join(directory, 'mcp.json')
  mkdirSync(directory)
  save(file, { mcpServers: {} })
  symlinkSync(directory, join(home, '.cursor'), 'junction')
  const manifest = join(home, '.atlas', 'atlas.json')

  save(manifest, {
    ...json(manifest),
    schema: mcpManifestSchema,
    mcp: {
      servers: {
        first: { command: 'node', hosts: ['cursor'] },
        second: { command: 'node', hosts: ['factory'] },
      },
    },
  })

  const before = [read(file), read(manifest)]

  const result = run(['sync', ...user])

  expect(result.code).toBe(1)
  expect(result.err).toContain('MCP first (cursor)')
  expect(result.err).toContain('MCP second (factory)')
  expect(result.err.match(/share one config file/g)).toHaveLength(2)
  expect([read(file), read(manifest)]).toEqual(before)
})

function expectSharedConflict(
  run: ReturnType<typeof workspace>['run'],
  snapshot: ReturnType<typeof workspace>['snapshot'],
  [one, two]: readonly [string, string],
  env: Record<string, string>,
  { home, file }: { readonly home: string; readonly file: string },
): void {
  let diagnostics: string[] | undefined

  for (const [first, second] of [
    [one, two],
    [two, one],
  ] as const) {
    const before = snapshot()
    const config = read(file)

    const result = run(
      [
        'mcp',
        'add',
        'tools',
        ...user,
        '--host',
        first,
        '--host',
        second,
        '--',
        'node',
      ],
      env,
    )

    expect(result.code).toBe(1)
    expect(result.err.match(/share one config file/g)).toHaveLength(2)

    expect(result.err).toContain(
      `share one config file at ~/${portablePath(relative(home, file))} but use different MCP writers`,
    )

    expect(result.err).not.toContain(portablePath(file))
    const lines = result.err.trim().split('\n').sort()
    expect(lines).toEqual(diagnostics ?? lines)
    diagnostics = lines
    expect(snapshot()).toEqual(before)
    expect(read(file)).toBe(config)
  }
}

test.each([
  {
    hosts: ['cursor', 'kiro', 'factory'],
    linked: 'kiro',
    skipped: 'Skipped 2 default hosts in user scope: cursor, kiro.',
  },
  {
    hosts: ['cursor', 'factory'],
    linked: 'factory',
    skipped: 'Skipped 1 default host in user scope: cursor.',
  },
])(
  'installs for Factory with unsupported linked default $linked',
  ({ hosts, linked, skipped }) => {
    const { run, home, calls } = workspace()
    expect(run(['init', ...user]).code).toBe(0)
    const profile = join(home, '.atlas', 'atlas.json')
    save(profile, { ...json(profile), hosts })

    const directory = join(
      home,
      linked === 'kiro' ? '.kiro/settings' : '.factory',
    )

    mkdirSync(directory, { recursive: true })
    const file = join(directory, 'mcp.json')
    save(file, { mcpServers: {} })
    const before = read(file)
    symlinkSync(directory, join(home, '.cursor'), 'junction')

    const result = run([
      'mcp',
      'add',
      'tools',
      ...user,
      '--env',
      'TOOLS_TOKEN',
      '--',
      'node',
    ])

    expect(result.code).toBe(0)
    expect(result.err).toBe('')
    expect(result.out).toContain(skipped)
    expect(result.out).toContain('MCP tools (factory)')

    if (linked === 'kiro') expect(read(file)).toBe(before)

    expect(json(join(home, '.factory', 'mcp.json')).mcpServers).toEqual({
      tools: {
        type: 'stdio',
        command: 'node',
        args: [],
        env: { TOOLS_TOKEN: '${TOOLS_TOKEN}' },
      },
    })

    expect(calls()).toEqual([])
  },
)

test('reports explicit linked Cursor and Kiro selections as unsupported', () => {
  const { run, home, snapshot } = workspace()
  expect(run(['init', ...user]).code).toBe(0)
  const directory = join(home, '.kiro', 'settings')
  mkdirSync(directory, { recursive: true })
  save(join(directory, 'mcp.json'), { mcpServers: {} })
  symlinkSync(directory, join(home, '.cursor'), 'junction')
  const before = snapshot()

  const result = run([
    'mcp',
    'add',
    'tools',
    ...user,
    '--host',
    'cursor',
    '--host',
    'kiro',
    '--env',
    'TOOLS_TOKEN',
    '--',
    'node',
  ])

  expect(result.code).toBe(1)
  expect(result.err.match(/Unsupported host or scope\./g)).toHaveLength(2)
  expect(result.err).toContain('MCP tools (cursor)')
  expect(result.err).toContain('MCP tools (kiro)')
  expect(result.err).not.toContain('share one config file')
  expect(snapshot()).toEqual(before)
})
