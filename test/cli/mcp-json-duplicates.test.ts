import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { json, mcpFixtures, read } from '../support/mcp-management.ts'

const workspace = mcpFixtures()

test('duplicate server names in mcpServers are reported in inspection and refused for add, replace, and remove', () => {
  const { cwd, installs, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'v1.js'])
      .code,
  ).toBe(0)

  expect(
    run(['mcp', 'add', 'other', '--host', 'cursor', '--', 'node', 'other.js'])
      .code,
  ).toBe(0)

  const ambiguous = [
    '{',
    '  "mcpServers": {',
    '    "tools": { "type": "stdio", "command": "manual" },',
    '    "tools": { "type": "stdio", "command": "node", "args": ["v1.js"] },',
    '    "other": { "type": "stdio", "command": "node", "args": ["other.js"] }',
    '  }',
    '}',
    '',
  ].join('\n')

  writeFileSync(file, ambiguous)

  const check = run(['sync', '--check'])
  expect(check.code).toBe(1)
  expect(check.err).toContain('appears more than once in mcpServers')

  const doctor = run(['doctor', '--json'])
  expect(doctor.code).toBe(1)

  expect(JSON.parse(doctor.out)).toContainEqual(
    expect.objectContaining({
      file: '.cursor/mcp.json',
      level: 'fail',
      message: expect.stringContaining('appears more than once in mcpServers'),
    }),
  )

  const replaceRefused = run([
    'mcp',
    'add',
    'tools',
    '--host',
    'cursor',
    '--',
    'node',
    'v2.js',
  ])

  expect(replaceRefused.code).toBe(1)
  expect(replaceRefused.err).toContain('appears more than once in mcpServers')
  expect(read(file)).toBe(ambiguous)

  const removeRefused = run(['mcp', 'remove', 'tools'])
  expect(removeRefused.code).toBe(1)
  expect(removeRefused.err).toContain('appears more than once in mcpServers')
  expect(read(file)).toBe(ambiguous)
  expect(json(installs).installs).toHaveLength(2)

  // Unrelated server in the same file can still be updated.
  const otherUpdated = run([
    'mcp',
    'add',
    'other',
    '--host',
    'cursor',
    '--',
    'node',
    'other-v2.js',
  ])

  expect(otherUpdated.code).toBe(0)
  expect(otherUpdated.out).toContain('Updated.')
  expect(read(file)).toContain('"command": "manual"')

  const duplicateUnowned = [
    '{',
    '  "mcpServers": {',
    '    "dup": { "type": "stdio", "command": "a" },',
    '    "dup": { "type": "stdio", "command": "b" }',
    '  }',
    '}',
    '',
  ].join('\n')

  writeFileSync(file, duplicateUnowned)

  const addRefused = run([
    'mcp',
    'add',
    'dup',
    '--host',
    'cursor',
    '--',
    'node',
  ])

  expect(addRefused.code).toBe(1)
  expect(addRefused.err).toContain('appears more than once in mcpServers')
  expect(read(file)).toBe(duplicateUnowned)
})

test('repeated root mcpServers key is refused on add, replace, remove, and inspection', () => {
  const { cwd, run, snapshot } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')
  mkdirSync(dirname(file), { recursive: true })

  const repeatedRoot = '{ "mcpServers": { "tools": {} }, "mcpServers": {} }\n'
  writeFileSync(file, repeatedRoot)
  const before = snapshot()

  const added = run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node'])
  expect(added.code).toBe(1)

  expect(added.err).toContain(
    'The root key "mcpServers" appears more than once',
  )

  expect(snapshot()).toEqual(before)

  // Install cleanly first, then introduce a repeated root mcpServers key.
  writeFileSync(file, '{ "mcpServers": {} }\n')

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'v1.js'])
      .code,
  ).toBe(0)

  const repeatedOwned =
    '{ "mcpServers": { "shadowed": {} }, "mcpServers": { "tools": { "type": "stdio", "command": "node", "args": ["v1.js"] } } }\n'

  writeFileSync(file, repeatedOwned)

  for (const command of [
    ['sync', '--check'],
    ['doctor'],
    ['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'v2.js'],
    ['mcp', 'remove', 'tools'],
  ]) {
    const result = run(command)
    expect(result.code).toBe(1)

    expect(result.out + result.err).toContain(
      'The root key "mcpServers" appears more than once',
    )

    expect(read(file)).toBe(repeatedOwned)
  }
})

test('repeated member key inside an entry is refused instead of rewriting and dropping comments', () => {
  const { cwd, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'v1.js'])
      .code,
  ).toBe(0)

  const repeatedMember = [
    '{',
    '  "mcpServers": {',
    '    "tools": {',
    '      // keep this comment',
    '      "command": "shadowed",',
    '      "type": "stdio",',
    '      "command": "node",',
    '      "args": ["v1.js"]',
    '    }',
    '  }',
    '}',
    '',
  ].join('\n')

  writeFileSync(file, repeatedMember)

  const check = run(['sync', '--check'])
  expect(check.code).toBe(1)
  expect(check.err).toContain('Member "command" appears more than once')

  const replaced = run([
    'mcp',
    'add',
    'tools',
    '--host',
    'cursor',
    '--',
    'node',
    'v2.js',
  ])

  expect(replaced.code).toBe(1)
  expect(replaced.err).toContain('Member "command" appears more than once')
  expect(read(file)).toBe(repeatedMember)
})

test('inspection scans duplicates on its single read and isolates one host failure from other hosts', () => {
  const { cwd, root, run } = workspace()
  const cursorFile = join(cwd, '.cursor', 'mcp.json')

  expect(
    run([
      'mcp',
      'add',
      'tools',
      '--host',
      'cursor',
      '--host',
      'kiro',
      '--',
      'node',
      's.js',
    ]).code,
  ).toBe(0)

  // Corrupt Cursor's file immediately after its first read. Because inspection
  // scans duplicates on the bytes already read, sync --check never rereads it.
  const preload = join(root, 'corrupt-after-read.ts')

  writeFileSync(
    preload,
    `
    import * as fs from 'node:fs'
    import { mock } from 'bun:test'
    const readFileSync = fs.readFileSync
    mock.module('node:fs', () => ({
      ...fs,
      readFileSync(path, options) {
        const result = readFileSync(path, options)
        if (path === ${JSON.stringify(cursorFile)})
          fs.writeFileSync(${JSON.stringify(cursorFile)}, '{ "mcpServers": { "tools": ')
        return result
      },
    }))
  `,
  )

  const singleReadCheck = run(['sync', '--check'], undefined, preload)
  expect(singleReadCheck.code).toBe(0)
  expect(singleReadCheck.out).toContain('MCP tools (cursor)')
  expect(singleReadCheck.out).toContain('MCP tools (kiro)')

  // Cursor's file is now invalid on disk, and Kiro's healthy result must still appear.
  const check = run(['sync', '--check'])
  expect(check.code).toBe(1)
  expect(check.err).toContain('MCP tools (cursor)')
  expect(check.out).toContain('MCP tools (kiro)')
  expect(check.out).toContain('Up to date.')

  const doctor = run(['doctor', '--json'])
  expect(doctor.code).toBe(1)

  expect(JSON.parse(doctor.out)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        file: '.cursor/mcp.json',
        level: 'fail',
        message: expect.stringContaining('MCP tools (cursor)'),
      }),
      expect.objectContaining({
        file: '.kiro/settings/mcp.json',
        level: 'ok',
        message: expect.stringContaining('MCP tools (kiro)'),
      }),
    ]),
  )
})

test('deeply nested unrelated remote entry succeeds across add, replace, remove, and inspection alongside a healthy host', () => {
  const { cwd, run } = workspace()
  const cursorFile = join(cwd, '.cursor', 'mcp.json')
  const kiroFile = join(cwd, '.kiro', 'settings', 'mcp.json')
  const depth = 22_000
  const deep = '{"a":'.repeat(depth) + '1' + '}'.repeat(depth)
  const remoteFragment = `"remote":{"url":"https://example.invalid","nested":${deep}}`

  mkdirSync(dirname(cursorFile), { recursive: true })
  writeFileSync(cursorFile, `{"mcpServers":{${remoteFragment}}}\n`)

  const added = run([
    'mcp',
    'add',
    'tools',
    '--host',
    'cursor',
    '--host',
    'kiro',
    '--',
    'node',
    'v1.js',
  ])

  expect(added.code).toBe(0)
  expect(read(cursorFile)).toContain(remoteFragment)

  expect(json(cursorFile).mcpServers.tools).toEqual({
    type: 'stdio',
    command: 'node',
    args: ['v1.js'],
  })

  expect(json(kiroFile).mcpServers.tools).toEqual({
    command: 'node',
    args: ['v1.js'],
  })

  const check = run(['sync', '--check'])
  expect(check.code).toBe(0)
  expect(check.out).toContain('MCP tools (cursor)')
  expect(check.out).toContain('MCP tools (kiro)')
  expect(check.out).toContain('Up to date.')

  const doctor = run(['doctor', '--json'])
  expect(doctor.code).toBe(0)

  expect(JSON.parse(doctor.out)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        file: '.cursor/mcp.json',
        level: 'ok',
        message: expect.stringContaining('MCP tools (cursor)'),
      }),
      expect.objectContaining({
        file: '.kiro/settings/mcp.json',
        level: 'ok',
        message: expect.stringContaining('MCP tools (kiro)'),
      }),
    ]),
  )

  const replaced = run([
    'mcp',
    'add',
    'tools',
    '--host',
    'cursor',
    '--host',
    'kiro',
    '--',
    'node',
    'v2.js',
  ])

  expect(replaced.code).toBe(0)
  expect(replaced.out).toContain('Updated.')
  expect(read(cursorFile)).toContain(remoteFragment)

  expect(json(cursorFile).mcpServers.tools).toEqual({
    type: 'stdio',
    command: 'node',
    args: ['v2.js'],
  })

  expect(json(kiroFile).mcpServers.tools).toEqual({
    command: 'node',
    args: ['v2.js'],
  })

  const removed = run(['mcp', 'remove', 'tools'])
  expect(removed.code).toBe(0)
  expect(removed.out).toContain('Removed.')
  expect(read(cursorFile)).toContain(remoteFragment)
  expect(Object.keys(json(cursorFile).mcpServers)).toEqual(['remote'])
  expect(json(kiroFile).mcpServers).toEqual({})
})
