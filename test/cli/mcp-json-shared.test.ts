import { existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { portablePath } from '../../src/files/index.ts'
import { json, mcpFixtures, read, save } from '../support/mcp-management.ts'

const workspace = mcpFixtures()

test('hosts linked to one file fail together in any order when formats differ, and single host updates to its own format', () => {
  const { home, run } = workspace()
  const scope = ['--scope', 'user']
  expect(run(['init', ...scope]).code).toBe(0)

  const kiroDir = join(home, '.kiro', 'settings')
  const sharedFile = join(kiroDir, 'mcp.json')
  mkdirSync(kiroDir, { recursive: true })

  // Link ~/.cursor -> ~/.kiro/settings: Cursor writes type: "stdio", Kiro omits type.
  symlinkSync(
    kiroDir,
    join(home, '.cursor'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )

  const expectedReason =
    'These hosts share one config file but expect different entry formats for "tools": cursor, kiro.'

  // Both orders fail every conflicting host with the same reason and write nothing.
  for (const order of [
    ['cursor', 'kiro'],
    ['kiro', 'cursor'],
  ] as const) {
    const result = run([
      'mcp',
      'add',
      'tools',
      ...scope,
      '--host',
      order[0],
      '--host',
      order[1],
      '--',
      'node',
      's.js',
    ])

    expect(result.code).toBe(1)
    expect(result.err).toContain('MCP tools (cursor)')
    expect(result.err).toContain('MCP tools (kiro)')
    expect(result.err).toContain(expectedReason)
    expect(existsSync(sharedFile)).toBe(false)
  }

  // Install Kiro alone, then verify both mixed orders fail and leave Kiro's entry intact.
  expect(
    run([
      'mcp',
      'add',
      'tools',
      ...scope,
      '--host',
      'kiro',
      '--',
      'node',
      's.js',
    ]).code,
  ).toBe(0)

  const kiroBytes = read(sharedFile)

  for (const order of [
    ['kiro', 'cursor'],
    ['cursor', 'kiro'],
  ] as const) {
    const conflict = run([
      'mcp',
      'add',
      'tools',
      ...scope,
      '--host',
      order[0],
      '--host',
      order[1],
      '--',
      'node',
      's.js',
    ])

    expect(conflict.code).toBe(1)
    expect(conflict.err).toContain(expectedReason)
    expect(read(sharedFile)).toBe(kiroBytes)
  }

  // Switching manifest to Cursor alone must NOT report Up to date; it must update to Cursor's format.
  const userManifest = join(home, '.atlas', 'atlas.json')
  const edited = json(userManifest)
  edited.mcp.servers.tools.hosts = ['cursor']
  save(userManifest, edited)

  const checkDrift = run(['sync', '--check', ...scope])
  expect(checkDrift.code).toBe(3)
  expect(checkDrift.out).toContain('would replace the entry')

  const cursorOnly = run([
    'mcp',
    'add',
    'tools',
    ...scope,
    '--host',
    'cursor',
    '--',
    'node',
    's.js',
  ])

  expect(cursorOnly.code).toBe(0)
  expect(cursorOnly.out).toContain('Updated.')

  expect(json(sharedFile).mcpServers.tools).toEqual({
    type: 'stdio',
    command: 'node',
    args: ['s.js'],
  })

  expect(run(['sync', ...scope]).code).toBe(0)
  expect(run(['sync', '--check', ...scope]).code).toBe(0)

  expect(run(['mcp', 'remove', 'tools', ...scope]).code).toBe(0)

  // Matching formats (Junie and Kiro) keep one shared write.
  mkdirSync(join(home, '.junie'), { recursive: true })

  symlinkSync(
    kiroDir,
    join(home, '.junie', 'mcp'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )

  const shared = run([
    'mcp',
    'add',
    'shared',
    ...scope,
    '--host',
    'junie',
    '--host',
    'kiro',
    '--',
    'node',
    's.js',
  ])

  expect(shared.code).toBe(0)
  expect(shared.out).toContain('MCP shared (junie)')
  expect(shared.out).toContain('MCP shared (kiro)')

  expect(json(sharedFile).mcpServers.shared).toEqual({
    command: 'node',
    args: ['s.js'],
  })

  expect(run(['sync', ...scope]).code).toBe(0)
  expect(run(['sync', '--check', ...scope]).code).toBe(0)
})

test('user-scope link pointing outside home prints both the link path and its target', () => {
  const { home, root, run } = workspace()
  const scope = ['--scope', 'user']
  expect(run(['init', ...scope]).code).toBe(0)

  const outside = join(root, 'outside-cursor')
  mkdirSync(outside)

  symlinkSync(
    outside,
    join(home, '.cursor'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )

  const refused = run([
    'mcp',
    'add',
    'tools',
    ...scope,
    '--host',
    'cursor',
    '--',
    'node',
  ])

  expect(refused.code).toBe(1)

  expect(refused.err).toContain(
    `${portablePath(join(home, '.cursor', 'mcp.json'))} -> ${portablePath(join(outside, 'mcp.json'))}`,
  )

  expect(existsSync(join(outside, 'mcp.json'))).toBe(false)
})
