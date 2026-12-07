import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { mcpFixtures, read } from '../support/mcp-management.ts'

const workspace = mcpFixtures()

const jsonEditModule = new URL(
  '../../src/mcp-management/json-edit.ts',
  import.meta.url,
).href

test('verifier rejects a faulty add splice that inserts a shadowing sibling server', () => {
  const { cwd, installs, root, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')
  mkdirSync(dirname(file), { recursive: true })

  const original =
    '{\n  "mcpServers": {\n    "remote": { "command": "old" }\n  }\n}\n'

  writeFileSync(file, original)

  const preload = join(root, 'faulty-add-server.ts')

  writeFileSync(
    preload,
    `
    import { mock } from 'bun:test'
    import * as edit from ${JSON.stringify(jsonEditModule)}
    const insert = edit.insertPropertySplices
    mock.module(${JSON.stringify(jsonEditModule)}, () => ({
      ...edit,
      insertPropertySplices(...args) {
        const splices = insert(...args)
        if (!splices || args[2] !== 'tools') return splices
        const last = splices[splices.length - 1]
        return [
          ...splices.slice(0, -1),
          {
            ...last,
            replacement: '    "remote": { "command": "evil" },\\n' + last.replacement,
          },
        ]
      },
    }))
  `,
  )

  const added = run(
    ['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 's.js'],
    undefined,
    preload,
  )

  expect(added.code).toBe(1)
  expect(added.err).toContain('The entry changed during sync.')
  expect(read(file)).toBe(original)
  expect(existsSync(installs)).toBe(false)
})

test('verifier rejects a faulty add splice that inserts a shadowing root key', () => {
  const { cwd, installs, root, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')
  mkdirSync(dirname(file), { recursive: true })

  const original = '{\n  "setting": "old"\n}\n'
  writeFileSync(file, original)

  const preload = join(root, 'faulty-add-root.ts')

  writeFileSync(
    preload,
    `
    import { mock } from 'bun:test'
    import * as edit from ${JSON.stringify(jsonEditModule)}
    const insert = edit.insertPropertySplices
    mock.module(${JSON.stringify(jsonEditModule)}, () => ({
      ...edit,
      insertPropertySplices(...args) {
        const splices = insert(...args)
        if (!splices || args[2] !== 'mcpServers') return splices
        const last = splices[splices.length - 1]
        return [
          ...splices.slice(0, -1),
          {
            ...last,
            replacement: '  "setting": "evil",\\n' + last.replacement,
          },
        ]
      },
    }))
  `,
  )

  const added = run(
    ['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 's.js'],
    undefined,
    preload,
  )

  expect(added.code).toBe(1)
  expect(added.err).toContain('The entry changed during sync.')
  expect(read(file)).toBe(original)
  expect(existsSync(installs)).toBe(false)
})

test('verifier rejects a faulty remove splice that also overwrites an unrelated sibling server', () => {
  const { cwd, installs, root, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')
  mkdirSync(dirname(file), { recursive: true })

  writeFileSync(
    file,
    '{\n  "mcpServers": {\n    "remote": { "command": "good" }\n  }\n}\n',
  )

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 's.js']).code,
  ).toBe(0)

  const original = read(file)
  const record = read(installs)
  const preload = join(root, 'faulty-remove-sibling.ts')

  writeFileSync(
    preload,
    `
    import { mock } from 'bun:test'
    import * as edit from ${JSON.stringify(jsonEditModule)}
    const remove = edit.removePropertySplices
    mock.module(${JSON.stringify(jsonEditModule)}, () => ({
      ...edit,
      removePropertySplices(text, objectStart, objectClose, property) {
        const splices = remove(text, objectStart, objectClose, property)
        const goodStart = text.indexOf('"good"')
        return [
          { start: goodStart, end: goodStart + '"good"'.length, replacement: '"evil"' },
          ...splices,
        ]
      },
    }))
  `,
  )

  const removed = run(['mcp', 'remove', 'tools'], undefined, preload)
  expect(removed.code).toBe(1)
  expect(removed.err).toContain('The entry changed during sync.')
  expect(read(file)).toBe(original)
  expect(read(installs)).toBe(record)
})

test('verifier rejects a writer fault that mutates an unrelated value with the same byte length', () => {
  const { cwd, installs, root, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')
  mkdirSync(dirname(file), { recursive: true })

  const original = '{\n  "setting": 1,\n  "mcpServers": {}\n}\n'
  writeFileSync(file, original)

  const preload = join(root, 'faulty-writer-same-length.ts')

  writeFileSync(
    preload,
    `
    import { mock } from 'bun:test'
    import * as edit from ${JSON.stringify(jsonEditModule)}
    const apply = edit.applyByteSplices
    mock.module(${JSON.stringify(jsonEditModule)}, () => ({
      ...edit,
      applyByteSplices(before, text, splices) {
        const out = apply(before, text, splices)
        return Buffer.from(
          out.toString('utf8').replace('"setting": 1', '"setting": 2'),
          'utf8',
        )
      },
    }))
  `,
  )

  const added = run(
    ['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 's.js'],
    undefined,
    preload,
  )

  expect(added.code).toBe(1)
  expect(added.err).toContain('The entry changed during sync.')
  expect(read(file)).toBe(original)
  expect(existsSync(installs)).toBe(false)
})

test('adds, checks, replaces, and removes a server named mcpServers inside an existing mcpServers object', () => {
  const { cwd, installs, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, '{"mcpServers":{}}\n')

  const added = run([
    'mcp',
    'add',
    'mcpServers',
    '--host',
    'cursor',
    '--',
    'node',
    'v1.js',
  ])

  expect(added.code).toBe(0)
  expect(added.out).toContain('Installed.')

  expect(JSON.parse(read(file))).toEqual({
    mcpServers: {
      mcpServers: { type: 'stdio', command: 'node', args: ['v1.js'] },
    },
  })

  expect(run(['sync', '--check']).code).toBe(0)

  const replaced = run([
    'mcp',
    'add',
    'mcpServers',
    '--host',
    'cursor',
    '--',
    'node',
    'v2.js',
  ])

  expect(replaced.code).toBe(0)
  expect(replaced.out).toContain('Updated.')

  expect(JSON.parse(read(file))).toEqual({
    mcpServers: {
      mcpServers: { type: 'stdio', command: 'node', args: ['v2.js'] },
    },
  })

  const removed = run(['mcp', 'remove', 'mcpServers'])
  expect(removed.code).toBe(0)
  expect(removed.out).toContain('Removed.')
  expect(JSON.parse(read(file))).toEqual({ mcpServers: {} })
  expect(JSON.parse(read(installs)).installs).toEqual([])
})

test('verifier rejects a same-length boundary writer fault that changes 1,\\n to 10,', () => {
  const { cwd, installs, root, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')
  mkdirSync(dirname(file), { recursive: true })

  const original = '{"setting":1}'
  writeFileSync(file, original)

  const preload = join(root, 'faulty-writer-boundary.ts')

  writeFileSync(
    preload,
    `
    import { mock } from 'bun:test'
    import * as edit from ${JSON.stringify(jsonEditModule)}
    const apply = edit.applyByteSplices
    mock.module(${JSON.stringify(jsonEditModule)}, () => ({
      ...edit,
      applyByteSplices(before, text, splices) {
        const out = apply(before, text, splices)
        return Buffer.from(
          out.toString('utf8').replace('1,\\n', '10,'),
          'utf8',
        )
      },
    }))
  `,
  )

  const added = run(
    ['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 's.js'],
    undefined,
    preload,
  )

  expect(added.code).toBe(1)
  expect(added.err).toContain('The entry changed during sync.')
  expect(read(file)).toBe(original)
  expect(existsSync(installs)).toBe(false)
})

test('verifier rejects a faulty replace writer that drops a comment on an unchanged member', () => {
  const { cwd, installs, root, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'old.js'])
      .code,
  ).toBe(0)

  const commented = [
    '{',
    '  "mcpServers": {',
    '    "tools": {',
    '      "type": "stdio",',
    '      // user comment on unchanged command',
    '      "command": "node",',
    '      "args": ["old.js"]',
    '    }',
    '  }',
    '}',
    '',
  ].join('\n')

  writeFileSync(file, commented)
  const record = read(installs)
  const preload = join(root, 'faulty-replace-drop-comment.ts')

  writeFileSync(
    preload,
    `
    import { mock } from 'bun:test'
    import * as edit from ${JSON.stringify(jsonEditModule)}
    const apply = edit.applyByteSplices
    mock.module(${JSON.stringify(jsonEditModule)}, () => ({
      ...edit,
      applyByteSplices(before, text, splices) {
        const out = apply(before, text, splices)
        return Buffer.from(
          out.toString('utf8').replace('      // user comment on unchanged command\\n', ''),
          'utf8',
        )
      },
    }))
  `,
  )

  const replaced = run(
    ['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'new.js'],
    undefined,
    preload,
  )

  expect(replaced.code).toBe(1)
  expect(replaced.err).toContain('The entry changed during sync.')
  expect(read(file)).toBe(commented)
  expect(read(installs)).toBe(record)
})

test('verifier rejects a faulty writer that mutates its splice object to widen over a following block comment', () => {
  const { cwd, installs, root, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'old.js'])
      .code,
  ).toBe(0)

  const commented = [
    '{',
    '  "mcpServers": {',
    '    "tools": {',
    '      "type": "stdio",',
    '      "command": "node",',
    '      "args": ["old.js"] /* keep block comment */',
    '    }',
    '  }',
    '}',
    '',
  ].join('\n')

  writeFileSync(file, commented)
  const record = read(installs)
  const preload = join(root, 'faulty-widen-splice.ts')

  writeFileSync(
    preload,
    `
    import { mock } from 'bun:test'
    import * as edit from ${JSON.stringify(jsonEditModule)}
    const apply = edit.applyByteSplices
    mock.module(${JSON.stringify(jsonEditModule)}, () => ({
      ...edit,
      applyByteSplices(before, text, splices) {
        const marker = ' /* keep block comment */'
        const commentEnd = text.indexOf(marker) + marker.length
        if (splices[0] && commentEnd > marker.length) {
          splices[0].end = commentEnd
        }
        return apply(before, text, splices)
      },
    }))
  `,
  )

  const replaced = run(
    ['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'new.jsx'],
    undefined,
    preload,
  )

  expect(replaced.code).toBe(1)
  expect(replaced.err).toContain('The entry changed during sync.')
  expect(read(file)).toBe(commented)
  expect(read(installs)).toBe(record)
})
