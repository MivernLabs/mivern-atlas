import { expect, test } from 'bun:test'
import { yamlStringKeys } from '../../src/mcp-management/yaml/index.ts'

// serde_yaml 0.9.34 reads these plain keys as strings (de.rs:1118-1146).
const strings = [
  'on',
  'off',
  'yes',
  'no',
  'y',
  'tools',
  '1_000',
  '0x',
  '+-1',
  '.5.',
  'nan',
  'True1',
]

// These plain keys resolve to null, a bool, an integer or a float. The yaml
// library rejects two null keys in one map, so the list holds one.
const others = [
  '~',
  'true',
  'FALSE',
  '0b101',
  '0x10',
  '0o17',
  '-0x10',
  '+12',
  '1e3',
  '1.5',
  '.inf',
  '-.Inf',
  '.NaN',
  '-9223372036854775808',
  '18446744073709551615',
]

test('matches only plain keys that serde_yaml reads as strings', () => {
  const lines = [...strings, ...others].map(
    (key) => `  ${key}:\n    timeout: 1`,
  )

  const names = yamlStringKeys(
    `extensions:\n${lines.join('\n')}\n`,
    'extensions',
  )

  expect([...(names ?? [])].sort()).toEqual([...strings].sort())
})

test('reads quoted keys as strings and digits with a leading zero as strings', () => {
  const text = `extensions:
  "true":
    timeout: 1
  '0x10':
    timeout: 1
  007:
    timeout: 1
  !!str 12:
    timeout: 1
`

  expect([...(yamlStringKeys(text, 'extensions') ?? [])].sort()).toEqual(
    ['007', '0x10', '12', 'true'].sort(),
  )
})

test('returns undefined for invalid YAML and an empty set without the section', () => {
  expect(yamlStringKeys('extensions: [', 'extensions')).toBeUndefined()
  expect(yamlStringKeys('GOOSE_MODEL: gpt\n', 'extensions')).toEqual(new Set())
})

// serde_yaml::Value cannot hold an integer that fits only u128 or i128, so
// Goose rejects the whole file and skips it.
test('returns undefined when a plain integer fits only 128 bits', () => {
  for (const wide of ['18446744073709551616', '-9223372036854775809', '0x1_0'])
    expect(
      yamlStringKeys(
        `extensions:\n  tools:\n    timeout: ${wide}\n`,
        'extensions',
      ),
    ).toEqual(wide === '0x1_0' ? new Set(['tools']) : undefined)

  expect(
    yamlStringKeys(
      'extensions:\n  18446744073709551616:\n    timeout: 1\n  tools:\n    timeout: 1\n',
      'extensions',
    ),
  ).toBeUndefined()

  // A plain key with a local tag reads as its untagged value, so only a
  // string value names an entry.
  expect(
    yamlStringKeys(
      'extensions:\n  !foo 123:\n    timeout: 1\n  ! true:\n    timeout: 1\n  !foo bar:\n    timeout: 1\n',
      'extensions',
    ),
  ).toEqual(new Set(['bar']))

  // serde_yaml reads a local tag on a plain scalar as untagged, and reads
  // !!int in any style as an integer that must fit 64 bits.
  for (const tagged of [
    '!!int 18446744073709551616',
    '!custom 18446744073709551616',
    '!!int "18446744073709551616"',
    "!!int '-9223372036854775809'",
    '!!int 340282366920938463463374607431768211456',
  ])
    expect(
      yamlStringKeys(
        `extensions:\n  tools:\n    timeout: ${tagged}\n`,
        'extensions',
      ),
    ).toBeUndefined()

  // Other tags, quoted local tags and URI tags load as strings.
  for (const tagged of [
    '!!str 18446744073709551616',
    '!custom "18446744073709551616"',
    '!<tag:example.com,2024:custom> 18446744073709551616',
  ])
    expect(
      yamlStringKeys(
        `extensions:\n  tools:\n    timeout: ${tagged}\n`,
        'extensions',
      ),
    ).toEqual(new Set(['tools']))

  // A number past i128 and u128 loads as a float, and a quoted one as a string.
  expect(
    yamlStringKeys(
      'big: 340282366920938463463374607431768211456\nq: "18446744073709551616"\nextensions:\n  tools: {}\n',
      'extensions',
    ),
  ).toEqual(new Set(['tools']))
})

test('follows aliases in keys and in the extensions value', () => {
  const keyAlias = `team:
  name: &extension tools
extensions:
  *extension :
    timeout: 60
`

  const mapAlias = `shared: &extensions
  tools:
    timeout: 60
extensions: *extensions
`

  expect(yamlStringKeys(keyAlias, 'extensions')).toEqual(new Set(['tools']))
  expect(yamlStringKeys(mapAlias, 'extensions')).toEqual(new Set(['tools']))
})
