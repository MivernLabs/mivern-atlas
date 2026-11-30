import { expect, test } from 'bun:test'
import { parseManifest } from '../../src/manifest/index.ts'

const parse = (value: unknown, profile: 'project' | 'user' = 'project') =>
  parseManifest(JSON.stringify(value), 'atlas.json', profile)

test('reads disabled sections at the root, in scopes and in a profile', () => {
  const manifest = parse({
    schema: 2,
    packs: { core: '1.2.0', typescript: '1.1.0' },
    disabled: {
      typescript: ['Runtime and style'],
      core: [
        'Spacing within functions',
        { heading: 'Examples', occurrence: 2 },
      ],
    },
    scopes: {
      'apps/web': {
        disabled: { react: ['Remote data'] },
        packs: { react: '1.0.0' },
      },
    },
  })

  expect(Object.keys(manifest)).toEqual([
    'schema',
    'packs',
    'disabled',
    'scopes',
  ])

  expect(Object.keys(manifest.disabled!)).toEqual(['core', 'typescript'])

  expect(manifest.disabled!.core).toEqual([
    'Spacing within functions',
    { heading: 'Examples', occurrence: 2 },
  ])

  expect(manifest.scopes!['apps/web']).toEqual({
    packs: { react: '1.0.0' },
    disabled: { react: ['Remote data'] },
  })

  expect(
    parse(
      { schema: 2, packs: { core: '1.2.0' }, disabled: { core: ['Tests'] } },
      'user',
    ).disabled,
  ).toEqual({ core: ['Tests'] })
})

test('drops empty disabled lists and objects', () => {
  const manifest = parse({
    schema: 2,
    packs: { core: '1.2.0' },
    disabled: { core: [] },
    scopes: { web: { packs: {}, disabled: {} } },
  })

  expect(manifest).toEqual({
    schema: 2,
    packs: { core: '1.2.0' },
    scopes: { web: { packs: {} } },
  })
})

test('refuses an entry for a pack the root or scope does not select', () => {
  expect(() =>
    parse({ schema: 2, packs: {}, disabled: { core: ['Tests'] } }),
  ).toThrow(
    'atlas.json disables sections of "core", which it does not select. Remove that entry from disabled or select the pack.',
  )

  expect(() =>
    parse({
      schema: 2,
      packs: { core: '1.2.0' },
      scopes: { web: { packs: {}, disabled: { core: ['Tests'] } } },
    }),
  ).toThrow('atlas.json scopes["web"] disables sections of "core"')
})

test.each([
  [
    'a string for a list',
    { core: 'Tests' },
    'Expected atlas.json disabled["core"]',
  ],
  ['a list for an object', ['Tests'], 'Expected disabled in atlas.json to map'],
  ['a number', { core: [1] }, 'Invalid disabled section'],
  ['occurrence 0', { core: [{ heading: 'A', occurrence: 0 }] }, 'Invalid'],
  [
    'a fractional occurrence',
    { core: [{ heading: 'A', occurrence: 1.5 }] },
    'Invalid',
  ],
  ['extra keys', { core: [{ heading: 'A', occurrence: 1, x: 1 }] }, 'Invalid'],
  ['a repeated heading', { core: ['Tests', ' tests '] }, 'more than once'],
  [
    'a repeated occurrence',
    {
      core: [
        { heading: 'A', occurrence: 2 },
        { heading: 'a', occurrence: 2 },
      ],
    },
    '"a" occurrence 2 more than once',
  ],
])('refuses disabled sections with %s', (_case, disabled, message) => {
  expect(() =>
    parse({ schema: 2, packs: { core: '1.2.0' }, disabled }),
  ).toThrow(message)
})

test('refuses other fields in a scope entry', () => {
  expect(() =>
    parse({ schema: 2, packs: {}, scopes: { web: { packs: {}, hosts: [] } } }),
  ).toThrow(
    'Expected atlas.json scopes["web"] to contain only a packs object and an optional disabled object.',
  )
})

test('refuses a heading listed both with and without an occurrence', () => {
  expect(() =>
    parse({
      schema: 2,
      packs: { core: '1.2.0' },
      disabled: { core: ['Examples', { heading: 'examples', occurrence: 2 }] },
    }),
  ).toThrow(
    'atlas.json disabled["core"] names "examples" both with and without an occurrence. Keep one form.',
  )
})

test('quotes pack names and headings in errors with hidden characters escaped', () => {
  expect(() =>
    parse({ schema: 2, packs: {}, disabled: { 'co\u202ere': ['Tests'] } }),
  ).toThrow(
    'atlas.json disables sections of "co\\u202ere", which it does not select.',
  )

  expect(() =>
    parse({
      schema: 2,
      packs: { core: '1.2.0' },
      disabled: {
        core: ['Ex\u200b', { heading: 'ex\u200b', occurrence: 2 }],
      },
    }),
  ).toThrow('names "ex\\u200b" both with and without an occurrence.')
})
