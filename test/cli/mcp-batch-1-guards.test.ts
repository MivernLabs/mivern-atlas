import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { targetLookup } from '../../src/mcp-management/targets.ts'
import { mcpFixtures, read, save } from '../support/mcp-management.ts'

const workspace = mcpFixtures()

const fileHosts = [
  {
    host: 'amp',
    path: '.amp/settings.json',
    keys: ['amp.mcpServers'],
    comments: true,
  },
  {
    host: 'factory',
    path: '.factory/mcp.json',
    keys: ['mcpServers'],
    comments: false,
  },
  { host: 'muse', path: '.mcp.json', keys: ['mcpServers'], comments: false },
  {
    host: 'opencode',
    path: 'opencode.jsonc',
    keys: ['mcp', 'servers'],
    comments: true,
  },
] as const

function fixture(spec: (typeof fileHosts)[number]) {
  const context = workspace()
  const file = join(context.cwd, spec.path)
  mkdirSync(dirname(file), { recursive: true })
  const add = ['mcp', 'add', 'tools', '--host', spec.host, '--']

  const wrap = (entries: unknown) =>
    spec.keys.reduceRight<unknown>((value, key) => ({ [key]: value }), entries)

  save(file, wrap({}))

  return { ...context, add, file, wrap }
}

test.each(fileHosts)(
  '$host rejects malformed JSON and repeated entry or table keys',
  (spec) => {
    const { run, file, add, wrap } = fixture(spec)
    const table = spec.keys.at(-1)
    const original = JSON.stringify(wrap({}))

    const duplicate = JSON.stringify(wrap({ marker: {} })).replace(
      '"marker":{}',
      '"tools":{},"tools":{}',
    )

    const repeated = original.replace(
      JSON.stringify(table) + ':{}',
      JSON.stringify(table) + ':{},' + JSON.stringify(table) + ':{}',
    )

    for (const [content, reason] of [
      [original.slice(0, -1), 'Cannot read'],
      [duplicate, 'appears more than once'],
      [repeated, 'appears more than once'],
    ] as const) {
      writeFileSync(file, content)
      const result = run([...add, 'node'])
      expect(result.code).toBe(1)
      expect(result.err).toContain(reason)
      expect(read(file)).toBe(content)
    }
  },
)

test.each(fileHosts.filter((spec) => !spec.comments))(
  '$host rejects comments in strict JSON without writing',
  (spec) => {
    const { run, file, add, wrap } = fixture(spec)
    const content = '// Keep this content\n' + JSON.stringify(wrap({}))
    writeFileSync(file, content)
    const result = run([...add, 'node'])
    expect(result.code).toBe(1)
    expect(result.err).toContain('Save it as valid JSON')
    expect(read(file)).toBe(content)
  },
)

test.each(fileHosts)(
  '$host writes an inline empty table and verifies the same entry before replacing or removing it',
  (spec) => {
    const { run, cwd, home, file, add, wrap } = fixture(spec)
    writeFileSync(file, JSON.stringify(wrap({})) + '\n')
    expect(run([...add, 'node', 'one.js']).code).toBe(0)
    const indent = '  '.repeat(spec.keys.length + 1)
    expect(read(file)).toContain('\n' + indent + '"tools": {')

    const target = targetLookup({
      scope: 'project',
      root: cwd,
      home,
      homeOverride: undefined,
    })(spec.host)

    expect(target.kind).toBe('supported')

    if (target.kind !== 'supported' || typeof target.replace !== 'function')
      throw new Error('Expected a file editor.')

    const before = read(file)
    const signal = new AbortController().signal
    const installedSha256 = '0'.repeat(64)
    const replace = target.replace

    expect(() =>
      replace('tools', { command: 'other' }, { signal, installedSha256 }),
    ).toThrow('entry changed')

    expect(() => target.remove('tools', signal, installedSha256)).toThrow(
      'entry changed',
    )

    expect(read(file)).toBe(before)

    const changed = run([...add, 'node-v2', 'one.js'])
    expect(changed.err).toBe('')
    expect(changed.code).toBe(0)
    expect(read(file)).toBe(before.replace('"node"', '"node-v2"'))
  },
)

test.each(fileHosts.filter((spec) => spec.comments))(
  '$host keeps member order and sibling comments and refuses comments inside changed values',
  (spec) => {
    const { run, file, add } = fixture(spec)
    expect(run([...add, 'node', 'one.js']).code).toBe(0)

    const before = read(file).replace(
      '"one.js"',
      '/* belongs to this value */ "one.js"',
    )

    writeFileSync(file, before)
    const changedCommand = run([...add, 'node-v2', 'one.js'])

    // OpenCode stores the command and arguments in the same array.
    if (spec.host === 'opencode') {
      expect(changedCommand.code).toBe(1)
      expect(read(file)).toBe(before)
    } else {
      expect(changedCommand.code).toBe(0)
      expect(read(file)).toBe(before.replace('"node"', '"node-v2"'))
    }

    const owned = read(file)
    const result = run([...add, 'node', 'next.js'])
    expect(result.code).toBe(1)
    expect(result.err).toContain('comment that this update would remove')
    expect(read(file)).toBe(owned)
  },
)

test('OpenCode verifies nested replacement steps before publishing a changed entry', () => {
  const { cwd, root, installs, run } = workspace()
  const file = join(cwd, 'opencode.jsonc')
  writeFileSync(file, '{"mcp":{"servers":{}}}\n')
  const add = ['mcp', 'add', 'tools', '--host', 'opencode', '--', 'node']
  expect(run([...add, 'old.js']).code).toBe(0)

  const comment = '// keep the transport comment'

  const before = read(file).replace(
    '"type": "local"',
    `${comment}\n      "type": "local"`,
  )

  writeFileSync(file, before)
  const ledger = read(installs)
  const preload = join(root, 'faulty-nested-splice.ts')

  const module = new URL(
    '../../src/mcp-management/json-edit.ts',
    import.meta.url,
  ).href

  writeFileSync(
    preload,
    `
    import { mock } from 'bun:test'
    import * as edit from ${JSON.stringify(module)}
    const apply = edit.applyByteSplices
    mock.module(${JSON.stringify(module)}, () => ({
      ...edit,
      applyByteSplices(before, text, splices) {
        const next = apply(before, text, splices)
        return Buffer.from(next.toString('utf8').replace(${JSON.stringify(comment)}, ''), 'utf8')
      },
    }))
    `,
  )

  const refused = run([...add, 'new.js'], undefined, preload)
  expect(refused.code).toBe(1)
  expect(refused.err).toContain('The entry changed during sync.')
  expect(read(file)).toBe(before)
  expect(read(installs)).toBe(ledger)

  expect(run([...add, 'new.js']).code).toBe(0)
  expect(read(file)).toContain(comment)
  expect(read(file)).toContain('"new.js"')
})
