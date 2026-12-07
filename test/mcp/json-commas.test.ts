import { expect, test } from 'bun:test'
import { parseJsonText } from '../../src/mcp-management/json-file.ts'

test('JSONC rejects a lone comma in an object or array', () => {
  for (const text of [
    '{ , }',
    '[ , ]',
    '{"a": [,]}',
    '{"a": {,}}',
    '{,"a": 1}',
  ])
    expect(() => parseJsonText(text, 'jsonc')).toThrow()
})

test('JSONC accepts trailing commas and comments', () => {
  expect(parseJsonText('{"a": 1,}', 'jsonc')).toEqual({ a: 1 })
  expect(parseJsonText('{"a": [1, 2,],}', 'jsonc')).toEqual({ a: [1, 2] })

  expect(
    parseJsonText('{\n  "a": { "b": 1, }, // note\n  /* x */\n}', 'jsonc'),
  ).toEqual({ a: { b: 1 } })
})

test('JSON with comments and no trailing commas rejects a trailing comma', () => {
  expect(() =>
    parseJsonText('{"a": 1,}', 'json-comments-no-trailing-commas'),
  ).toThrow()
})
