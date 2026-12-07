import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from 'bun:test'
import { jsonHosts, parseJsonc } from '../support/mcp-json-hosts.ts'
import { mcpFixtures, read } from '../support/mcp-management.ts'

const workspace = mcpFixtures()

for (const spec of jsonHosts) {
  test(`${spec.host} preserves comments, key order, unknown fields, and native remote entries across add, replace, and remove`, () => {
    const { cwd, run, calls } = workspace()
    const file = join(cwd, spec.projectPath)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, spec.fixture)

    const originalDoc = parseJsonc(file)

    const originalServerKeys = Object.keys(
      originalDoc.mcpServers as Record<string, unknown>,
    )

    const add = ['mcp', 'add', 'tools', '--host', spec.host, '--', 'node']
    expect(run([...add, 'v1.js'], { PATH: '' }).code).toBe(0)

    const afterAddText = read(file)
    const afterAddDoc = parseJsonc(file)
    const afterAddServers = afterAddDoc.mcpServers as Record<string, unknown>

    expect(Object.keys(afterAddServers)).toEqual([
      ...originalServerKeys,
      'tools',
    ])

    expect(afterAddDoc).toMatchObject(originalDoc)

    for (const line of spec.fixture
      .split('\n')
      .filter((l) => l.includes('//') || l.includes('/*')))
      expect(afterAddText).toContain(line.trim())

    expect(run([...add, 'v2.js'], { PATH: '' }).code).toBe(0)

    const afterReplaceText = read(file)
    const afterReplaceDoc = parseJsonc(file)

    const afterReplaceServers = afterReplaceDoc.mcpServers as Record<
      string,
      unknown
    >

    expect(Object.keys(afterReplaceServers)).toEqual([
      ...originalServerKeys,
      'tools',
    ])

    expect(afterReplaceServers.tools).toEqual({
      ...(spec.type !== undefined && { type: spec.type }),
      command: 'node',
      args: ['v2.js'],
    })

    expect(afterReplaceDoc).toMatchObject(originalDoc)

    for (const line of spec.fixture
      .split('\n')
      .filter((l) => l.includes('//') || l.includes('/*')))
      expect(afterReplaceText).toContain(line.trim())

    expect(run(['mcp', 'remove', 'tools'], { PATH: '' }).code).toBe(0)

    const afterRemoveText = read(file)
    expect(parseJsonc(file)).toEqual(originalDoc)

    expect(
      Object.keys(
        (parseJsonc(file).mcpServers as Record<string, unknown>) ?? {},
      ),
    ).toEqual(originalServerKeys)

    for (const line of spec.fixture
      .split('\n')
      .filter((l) => l.includes('//') || l.includes('/*')))
      expect(afterRemoveText).toContain(line.trim())

    expect(calls()).toEqual([])
  })
}

test('replace edits only changed members inside the entry, preserving inner comments and key order', () => {
  const { cwd, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'old.js'])
      .code,
  ).toBe(0)

  writeFileSync(
    file,
    [
      '{',
      '  "mcpServers": {',
      '    "tools": {',
      '      // keep args comment',
      '      "args": ["old.js"],',
      '      // keep command comment',
      '      "command": "node",',
      '      "type": "stdio"',
      '    }',
      '  }',
      '}',
      '',
    ].join('\n'),
  )

  expect(run(['sync', '--check']).code).toBe(0)

  const updated = run([
    'mcp',
    'add',
    'tools',
    '--host',
    'cursor',
    '--',
    'node',
    'new.js',
  ])

  expect(updated.code).toBe(0)
  expect(updated.out).toContain('Updated.')

  const afterUpdate = read(file)
  expect(afterUpdate).toContain('// keep args comment')
  expect(afterUpdate).toContain('// keep command comment')

  expect(afterUpdate.indexOf('"args"')).toBeLessThan(
    afterUpdate.indexOf('"command"'),
  )

  expect(parseJsonc(file).mcpServers).toEqual({
    tools: { type: 'stdio', command: 'node', args: ['new.js'] },
  })

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node']).code,
  ).toBe(0)

  const afterDrop = read(file)
  expect(afterDrop).toContain('// keep args comment')
  expect(afterDrop).toContain('// keep command comment')

  expect(parseJsonc(file).mcpServers).toEqual({
    tools: { type: 'stdio', command: 'node' },
  })

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'again.js'])
      .code,
  ).toBe(0)

  const afterReadd = read(file)
  expect(afterReadd).toContain('// keep args comment')
  expect(afterReadd).toContain('// keep command comment')

  expect(parseJsonc(file).mcpServers).toEqual({
    tools: { type: 'stdio', command: 'node', args: ['again.js'] },
  })
})

test('replace refuses to drop a comment inside a changed or dropped member value', () => {
  const { cwd, run, snapshot } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'v1.js'])
      .code,
  ).toBe(0)

  const withCommentedArgs = [
    '{',
    '  "mcpServers": {',
    '    "tools": {',
    '      "type": "stdio",',
    '      "command": "node",',
    '      "args": [ /* keep this note */ "v1.js" ]',
    '    }',
    '  }',
    '}',
    '',
  ].join('\n')

  writeFileSync(file, withCommentedArgs)
  const before = snapshot()

  // Changing args must refuse and keep the comment and manifest untouched.
  const changeRefused = run([
    'mcp',
    'add',
    'tools',
    '--host',
    'cursor',
    '--',
    'node',
    'v2.js',
  ])

  expect(changeRefused.code).toBe(1)
  expect(changeRefused.err).toContain('Member "args"')
  expect(changeRefused.err).toContain('Remove the comment or the entry')
  expect(snapshot()).toEqual(before)

  // Dropping args must also refuse.
  const dropRefused = run([
    'mcp',
    'add',
    'tools',
    '--host',
    'cursor',
    '--',
    'node',
  ])

  expect(dropRefused.code).toBe(1)
  expect(dropRefused.err).toContain('Member "args"')
  expect(snapshot()).toEqual(before)

  // Changing only command keeps commented args untouched and succeeds.
  const commandChanged = run([
    'mcp',
    'add',
    'tools',
    '--host',
    'cursor',
    '--',
    'bun',
    'v1.js',
  ])

  expect(commandChanged.code).toBe(0)
  expect(read(file)).toContain('/* keep this note */')
})

test('replace refuses to drop a trailing comment on a removed member while keeping trailing comments on unchanged members', () => {
  const { cwd, run, snapshot } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')

  expect(
    run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node', 'old.js'])
      .code,
  ).toBe(0)

  const openingBraceComment = [
    '{',
    '  "mcpServers": {',
    '    "tools": { "args": ["old.js"], // keep note about command',
    '      "command": "node",',
    '      "type": "stdio"',
    '    }',
    '  }',
    '}',
    '',
  ].join('\n')

  writeFileSync(file, openingBraceComment)
  const before = snapshot()

  const refused = run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node'])

  expect(refused.code).toBe(1)
  expect(refused.err).toContain('Member "args"')
  expect(refused.err).toContain('Remove the comment or the entry')
  expect(snapshot()).toEqual(before)

  // Moving the trailing comment onto the unchanged command member lets args drop cleanly.
  const unchangedMemberComment = [
    '{',
    '  "mcpServers": {',
    '    "tools": {',
    '      "type": "stdio",',
    '      "command": "node", // keep command note',
    '      "args": ["old.js"]',
    '    }',
    '  }',
    '}',
    '',
  ].join('\n')

  writeFileSync(file, unchangedMemberComment)

  const dropped = run(['mcp', 'add', 'tools', '--host', 'cursor', '--', 'node'])
  expect(dropped.code).toBe(0)
  expect(dropped.out).toContain('Updated.')
  expect(read(file)).toContain('// keep command note')

  expect(parseJsonc(file).mcpServers).toEqual({
    tools: { type: 'stdio', command: 'node' },
  })
})

test('removes trailing same-line comments on both indented lines and opening-brace lines', () => {
  const { cwd, run } = workspace()
  const file = join(cwd, '.kiro', 'settings', 'mcp.json')

  expect(
    run(['mcp', 'add', 'tools', '--host', 'kiro', '--', 'node', 't.js']).code,
  ).toBe(0)

  writeFileSync(
    file,
    [
      '{',
      '  "mcpServers": {',
      '    // keep alpha comment',
      '    "alpha": { "command": "a" }, // keep alpha trailing',
      '    "tools": { "command": "node", "args": ["t.js"] }, // drop with tools',
      '    // keep beta comment',
      '    "beta": { "command": "b" }',
      '  }',
      '}',
      '',
    ].join('\n'),
  )

  expect(run(['mcp', 'remove', 'tools']).code).toBe(0)

  const afterIndented = read(file)
  expect(afterIndented).not.toContain('drop with tools')
  expect(afterIndented).toContain('// keep alpha comment')
  expect(afterIndented).toContain('// keep alpha trailing')
  expect(afterIndented).toContain('// keep beta comment')

  expect(parseJsonc(file).mcpServers).toEqual({
    alpha: { command: 'a' },
    beta: { command: 'b' },
  })

  // Entry starting on the same line as the opening brace with a trailing // comment.
  expect(
    run(['mcp', 'add', 'brace', '--host', 'kiro', '--', 'node', 'b.js']).code,
  ).toBe(0)

  writeFileSync(
    file,
    [
      '{',
      '  "mcpServers": { "brace": { "command": "node", "args": ["b.js"] }, // drop brace comment',
      '    "alpha": { "command": "a" }',
      '  }',
      '}',
      '',
    ].join('\n'),
  )

  expect(run(['mcp', 'remove', 'brace']).code).toBe(0)

  const afterBrace = read(file)
  expect(afterBrace).not.toContain('drop brace comment')
  expect(parseJsonc(file).mcpServers).toEqual({ alpha: { command: 'a' } })
})

test('remove keeps a standalone comment on its own line between an entry closing brace and its comma', () => {
  const { cwd, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')

  expect(
    run(['mcp', 'add', 'first', '--host', 'cursor', '--', 'node', '1.js']).code,
  ).toBe(0)

  expect(
    run(['mcp', 'add', 'second', '--host', 'cursor', '--', 'node', '2.js'])
      .code,
  ).toBe(0)

  writeFileSync(
    file,
    [
      '{',
      '  "mcpServers": {',
      '    "first": {',
      '      "type": "stdio",',
      '      "command": "node",',
      '      "args": ["1.js"]',
      '    }',
      '    // keep standalone comment before comma',
      '    ,',
      '    "second": {',
      '      "type": "stdio",',
      '      "command": "node",',
      '      "args": ["2.js"]',
      '    }',
      '  }',
      '}',
      '',
    ].join('\n'),
  )

  const removed = run(['mcp', 'remove', 'first'])
  expect(removed.code).toBe(0)
  expect(removed.out).toContain('Removed.')

  const after = read(file)
  expect(after).toContain('// keep standalone comment before comma')

  expect(parseJsonc(file).mcpServers).toEqual({
    second: { type: 'stdio', command: 'node', args: ['2.js'] },
  })
})

for (const [label, eol] of [
  ['LF', '\n'],
  ['CRLF', '\r\n'],
] as const) {
  test(`remove handles a comma on the next line (${label}) and preserves comments`, () => {
    const { cwd, run } = workspace()
    const file = join(cwd, '.cursor', 'mcp.json')

    expect(
      run(['mcp', 'add', 'first', '--host', 'cursor', '--', 'node', '1.js'])
        .code,
    ).toBe(0)

    expect(
      run(['mcp', 'add', 'second', '--host', 'cursor', '--', 'node', '2.js'])
        .code,
    ).toBe(0)

    writeFileSync(
      file,
      [
        '{',
        '  // keep top comment',
        '  "mcpServers": {',
        '    "first": {',
        '      "type": "stdio",',
        '      "command": "node",',
        '      "args": ["1.js"]',
        '    }',
        '    ,',
        '    // keep second comment',
        '    "second": {',
        '      "type": "stdio",',
        '      "command": "node",',
        '      "args": ["2.js"]',
        '    }',
        '  }',
        '}',
        '',
      ].join(eol),
    )

    const removed = run(['mcp', 'remove', 'first'])
    expect(removed.code).toBe(0)
    expect(removed.out).toContain('Removed.')

    const after = read(file)
    expect(after).toContain('// keep top comment')
    expect(after).toContain('// keep second comment')

    if (eol === '\r\n') expect(after).toContain('\r\n')

    expect(parseJsonc(file).mcpServers).toEqual({
      second: { type: 'stdio', command: 'node', args: ['2.js'] },
    })
  })
}

test('adds mcpServers into an existing JSON file without mcpServers, preserves CRLF, and handles removing first/middle/last/only entries', () => {
  const { cwd, run } = workspace()
  const file = join(cwd, '.cursor', 'mcp.json')
  mkdirSync(dirname(file), { recursive: true })

  writeFileSync(
    file,
    '{\r\n  // Keep top comment\r\n  "extra": "é 😀"\r\n}\r\n',
  )

  expect(
    run(['mcp', 'add', 'first', '--host', 'cursor', '--', 'node', '1.js']).code,
  ).toBe(0)

  expect(
    run(['mcp', 'add', 'middle', '--host', 'cursor', '--', 'node', '2.js'])
      .code,
  ).toBe(0)

  expect(
    run(['mcp', 'add', 'last', '--host', 'cursor', '--', 'node', '3.js']).code,
  ).toBe(0)

  const withThree = read(file)
  expect(withThree).toContain('\r\n')
  expect(withThree).toContain('// Keep top comment')

  expect(
    Object.keys(parseJsonc(file).mcpServers as Record<string, unknown>),
  ).toEqual(['first', 'middle', 'last'])

  expect(run(['mcp', 'remove', 'middle']).code).toBe(0)

  expect(
    Object.keys(parseJsonc(file).mcpServers as Record<string, unknown>),
  ).toEqual(['first', 'last'])

  expect(run(['mcp', 'remove', 'first']).code).toBe(0)

  expect(
    Object.keys(parseJsonc(file).mcpServers as Record<string, unknown>),
  ).toEqual(['last'])

  expect(run(['mcp', 'remove', 'last']).code).toBe(0)
  expect(parseJsonc(file)).toEqual({ extra: 'é 😀', mcpServers: {} })
  expect(read(file)).toContain('// Keep top comment')
})
