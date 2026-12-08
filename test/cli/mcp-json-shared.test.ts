import {
  existsSync,
  mkdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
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
    expect(result.err).not.toContain(portablePath(sharedFile))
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

test('preview, doctor, and sync agree on comment refusals for another host sharing one file', () => {
  const { home, run } = workspace()
  const scope = ['--scope', 'user']
  expect(run(['init', ...scope]).code).toBe(0)

  const kiroDir = join(home, '.kiro', 'settings')
  const sharedFile = join(kiroDir, 'mcp.json')
  mkdirSync(kiroDir, { recursive: true })
  mkdirSync(join(home, '.junie'), { recursive: true })

  symlinkSync(
    kiroDir,
    join(home, '.junie', 'mcp'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )

  expect(
    run(['mcp', 'add', 'a', ...scope, '--host', 'kiro', '--', 'node', 'a.js'])
      .code,
  ).toBe(0)

  expect(
    run(['mcp', 'add', 'b', ...scope, '--host', 'junie', '--', 'node', 'b1.js'])
      .code,
  ).toBe(0)

  const withComment = [
    '{',
    '  "mcpServers": {',
    '    "a": {',
    '      "command": "node",',
    '      "args": ["a.js"]',
    '    },',
    '    "b": {',
    '      "command": "node",',
    '      "args": [ /* keep */ "b1.js" ]',
    '    }',
    '  }',
    '}',
    '',
  ].join('\n')

  writeFileSync(sharedFile, withComment)

  const userManifest = join(home, '.atlas', 'atlas.json')
  const edited = json(userManifest)
  edited.mcp.servers.b.args = ['b2.js']
  save(userManifest, edited)

  const check = run(['sync', '--check', ...scope])
  expect(check.code).toBe(1)
  expect(check.err).toContain('Member "args"')
  expect(check.err).toContain('MCP b (junie)')
  expect(check.out).not.toContain('would replace the entry')

  const doctor = run(['doctor', '--json', ...scope])
  expect(doctor.code).toBe(1)

  expect(JSON.parse(doctor.out)).toContainEqual(
    expect.objectContaining({
      level: 'fail',
      message: expect.stringContaining('Member "args"'),
    }),
  )

  const synced = run(['sync', ...scope])
  expect(synced.code).toBe(1)
  expect(synced.err).toContain('Member "args"')
  expect(read(sharedFile)).toBe(withComment)
})

test('recovering a shared file onto another host updates the install record without rewriting the config and allows later removal', () => {
  const { home, run } = workspace()
  const scope = ['--scope', 'user']
  expect(run(['init', ...scope]).code).toBe(0)

  const junieDir = join(home, '.junie', 'mcp')
  const sharedFile = join(junieDir, 'mcp.json')
  const userManifest = join(home, '.atlas', 'atlas.json')
  const userInstalls = join(home, '.atlas', 'mcp-installs.json')
  mkdirSync(junieDir, { recursive: true })
  mkdirSync(join(home, '.kiro'), { recursive: true })

  const linkType = process.platform === 'win32' ? 'junction' : 'dir'
  symlinkSync(junieDir, join(home, '.kiro', 'settings'), linkType)
  symlinkSync(junieDir, join(home, '.cursor'), linkType)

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

  expect(json(userInstalls).installs[0].host).toBe('kiro')

  const conflict = run([
    'mcp',
    'add',
    'tools',
    ...scope,
    '--host',
    'cursor',
    '--host',
    'junie',
    '--',
    'node',
    's.js',
  ])

  expect(conflict.code).toBe(1)

  const edited = json(userManifest)
  edited.mcp.servers.tools.hosts = ['junie']
  save(userManifest, edited)

  const beforeInode = statSync(sharedFile).ino
  const beforeBytes = read(sharedFile)

  const checkBefore = run(['sync', '--check', ...scope])
  expect(checkBefore.code).toBe(3)
  expect(checkBefore.out).toContain('would update its install record')

  const synced = run(['sync', ...scope])
  expect(synced.code).toBe(0)
  expect(synced.out).toContain('Updated its install record.')
  expect(statSync(sharedFile).ino).toBe(beforeInode)
  expect(read(sharedFile)).toBe(beforeBytes)
  expect(json(userInstalls).installs[0].host).toBe('junie')
  expect(run(['sync', '--check', ...scope]).code).toBe(0)

  // Point the now-unselected Kiro folder elsewhere; Junie removal must still succeed.
  rmSync(join(home, '.kiro', 'settings'))
  mkdirSync(join(home, '.kiro', 'settings'))

  const removed = run(['mcp', 'remove', 'tools', ...scope])
  expect(removed.code).toBe(0)
  expect(json(sharedFile).mcpServers).toEqual({})
  expect(json(userInstalls).installs).toEqual([])
})

test('preview caches an absent shared file even when the file appears before a second host is inspected', () => {
  const { home, root, run } = workspace()
  const scope = ['--scope', 'user']
  expect(run(['init', ...scope]).code).toBe(0)

  const kiroDir = join(home, '.kiro', 'settings')
  const sharedFile = join(kiroDir, 'mcp.json')
  const userManifest = join(home, '.atlas', 'atlas.json')
  mkdirSync(kiroDir, { recursive: true })
  mkdirSync(join(home, '.junie'), { recursive: true })

  symlinkSync(
    kiroDir,
    join(home, '.junie', 'mcp'),
    process.platform === 'win32' ? 'junction' : 'dir',
  )

  const manifest = json(userManifest)
  manifest.schema = 3

  manifest.mcp = {
    servers: {
      a: { command: 'node', args: ['a.js'], hosts: ['kiro'] },
      b: { command: 'node', args: ['b.js'], hosts: ['junie'] },
    },
  }

  save(userManifest, manifest)

  const appeared =
    JSON.stringify(
      {
        mcpServers: {
          a: { command: 'node', args: ['a.js'] },
          b: { command: 'node', args: ['b.js'] },
        },
      },
      null,
      2,
    ) + '\n'

  const jsonFileModule = new URL(
    '../../src/mcp-management/json-file.ts',
    import.meta.url,
  ).href

  const preload = join(root, 'appear-between-reads.ts')

  writeFileSync(
    preload,
    `
    import { writeFileSync } from 'node:fs'
    import { mock } from 'bun:test'
    import * as jsonFile from ${JSON.stringify(jsonFileModule)}
    const readWithText = jsonFile.readJsonFileWithText
    let created = false
    mock.module(${JSON.stringify(jsonFileModule)}, () => ({
      ...jsonFile,
      readJsonFileWithText(path, format) {
        const result = readWithText(path, format)
        if (!created && result === undefined && path === ${JSON.stringify(sharedFile)}) {
          created = true
          writeFileSync(${JSON.stringify(sharedFile)}, ${JSON.stringify(appeared)})
        }
        return result
      },
    }))
  `,
  )

  const check = run(['sync', '--check', ...scope], undefined, preload)
  expect(existsSync(sharedFile)).toBe(true)
  expect(read(sharedFile)).toBe(appeared)
  expect(check.code).toBe(3)
  expect(check.out).toContain('MCP a (kiro)')
  expect(check.out).toContain('MCP b (junie)')

  expect(
    check.out.match(/Missing entry\. Sync would install it\./g),
  ).toHaveLength(2)
})
