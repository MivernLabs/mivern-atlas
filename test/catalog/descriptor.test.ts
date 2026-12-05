import { readFileSync } from 'node:fs'
import { expect, test } from 'bun:test'
import {
  resolvePack,
  materializeDescriptor,
  parseDescriptor,
  inspectDescriptor,
} from '../../src/catalog/index.ts'

const example = {
  schema: 1,
  name: 'review',
  version: '1.2.0',
  resources: [
    { kind: 'instructions', path: '1.2.0/rules.md' },
    { kind: 'skill', path: '1.2.0/skills/review' },
    { kind: 'instructions', path: '1.2.0/checks.md' },
  ],
}

test('materializes declarative instructions in order and leaves skill resources for host installation', () => {
  const descriptor = parseDescriptor(
    JSON.stringify(example),
    'review/1.2.0.json',
  )

  expect(descriptor.description).toBeUndefined()

  const reads: string[] = []

  const pack = materializeDescriptor(descriptor, (path) => {
    reads.push(path)

    return path === '1.2.0/rules.md' ? '# Review' : '# Checks'
  })

  expect(reads).toEqual(['1.2.0/rules.md', '1.2.0/checks.md'])

  expect(pack).toEqual({
    name: 'review',
    version: '1.2.0',
    markdown: '# Review\n\n# Checks',
  })

  expect(descriptor.resources[1]).toEqual({
    kind: 'skill',
    path: '1.2.0/skills/review',
  })
})

test('preserves a one-line description during parsing and materialization', () => {
  const description = 'Review checklists and verification steps'

  const descriptor = parseDescriptor(
    JSON.stringify({ ...example, description }),
    'review/1.2.0.json',
  )

  expect(descriptor.description).toBe(description)

  expect(materializeDescriptor(descriptor, () => '# Review').description).toBe(
    description,
  )
})

test.each([
  ['ASCII', 'a'],
  ['supplementary', '🙂'],
])('accepts exactly 120 %s code points', (_, character) => {
  const description = character.repeat(120)
  const raw = JSON.stringify({ ...example, description })

  expect(parseDescriptor(raw, 'review/1.2.0.json').description).toBe(
    description,
  )
})

test.each([
  ['empty', ''],
  ['only spaces', '   '],
  ['non-string', null],
  ['121 ASCII code points', 'a'.repeat(121)],
  ['121 supplementary code points', '🙂'.repeat(121)],
  ['leading space', ' Review'],
  ['trailing space', 'Review '],
  ['unpaired high surrogate', 'Review\ud800checks'],
  ['unpaired low surrogate', 'Review\udfffchecks'],
  ['newline', 'Review\nchecks'],
  ['carriage return', 'Review\rchecks'],
  ['tab', 'Review\tchecks'],
  ['Unicode line separator', 'Review\u2028checks'],
  ['ANSI escape', 'Review\x1b[31mchecks'],
  ['C1 control', 'Review\u0085checks'],
  ['DEL', 'Review\x7fchecks'],
  ['bidi control', 'Review\u202echecks'],
  ['zero-width space', 'Review\u200bchecks'],
])('rejects a description containing %s', (_, description) => {
  expect(() =>
    parseDescriptor(
      JSON.stringify({ ...example, description }),
      'review/1.2.0.json',
    ),
  ).toThrow('Invalid description in pack descriptor review/1.2.0.json')
})

test('rejects unknown descriptor keys with or without a description field', () => {
  for (const fields of [
    { extra: true },
    { description: 'Review', extra: true },
  ]) {
    expect(() =>
      parseDescriptor(JSON.stringify({ ...example, ...fields }), 'review.json'),
    ).toThrow('Invalid pack descriptor review.json')
  }
})

test('rejects resource paths that could address a different file on a supported platform', () => {
  for (const path of [
    '../rules.md',
    'rules/../checks.md',
    '/rules.md',
    'C:/rules.md',
    'rules\\checks.md',
    'rules//checks.md',
    'rules/./checks.md',
    'NUL.md',
    'rules /checks.md',
    'rules/%2e%2e/checks.md',
    'rules.txt',
  ]) {
    expect(() =>
      parseDescriptor(
        JSON.stringify({
          ...example,
          resources: [{ kind: 'instructions', path }],
        }),
        'review/1.2.0.json',
      ),
    ).toThrow('safe relative path')
  }
})

test('rejects unsupported schema, version ranges, and case-folded path collisions', () => {
  expect(() =>
    parseDescriptor(JSON.stringify({ ...example, schema: 2 }), 'v2.json'),
  ).toThrow('schema 1')

  expect(() =>
    parseDescriptor(
      JSON.stringify({ ...example, version: '^1.2.0' }),
      'range.json',
    ),
  ).toThrow('exact stable version')

  expect(() =>
    parseDescriptor(
      JSON.stringify({
        ...example,
        resources: [
          { kind: 'instructions', path: 'rules.md' },
          { kind: 'instructions', path: 'Rules.md' },
        ],
      }),
      'duplicate.json',
    ),
  ).toThrow('Duplicate resource path')
})

test('bundled declarative packs preserve the previous version and instruction text', () => {
  for (const [name, metadata] of [
    ['core', {}],
    [
      'react',
      {
        description: 'React remote data, components, hooks and browser review',
      },
    ],
  ] as const) {
    const original = readFileSync(
      new URL(`../../packs/${name}/1.0.0.md`, import.meta.url),
      'utf8',
    )

    expect(resolvePack(name, '1.0.0')).toEqual({
      name,
      version: '1.0.0',
      markdown: original,
      ...metadata,
    })
  }
})

test('keeps usable resources for inspection without returning an invalid descriptor', () => {
  for (const fields of [
    { description: ' invalid' },
    { resources: [...example.resources, example.resources[0]] },
    { resources: [{ kind: 'instructions', path: '../outside.md' }] },
  ]) {
    const result = inspectDescriptor(
      JSON.stringify({ ...example, ...fields }),
      'review/1.2.0.json',
    )

    expect(result.problems).toHaveLength(1)
    expect(result.descriptor).toBeUndefined()
    expect(result.identity).toEqual({ name: 'review', version: '1.2.0' })
  }
})

test('returns descriptor problems in the order installation reports them', () => {
  const raw = JSON.stringify({
    ...example,
    schema: 2,
    description: ' invalid',
    resources: [{ kind: 'instructions', path: '../outside.md' }],
  })

  const label = 'review/1.2.0.json'
  const result = inspectDescriptor(raw, label)

  expect(result.problems).toEqual([
    expect.stringContaining('Expected schema 1'),
    expect.stringContaining('Invalid description'),
    expect.stringContaining('Entry 1 needs a safe relative path'),
  ])

  expect(() => parseDescriptor(raw, label)).toThrow(result.problems[0])
})
