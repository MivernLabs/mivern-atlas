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
  '18446744073709551616',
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
