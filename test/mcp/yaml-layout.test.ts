import { expect, test } from 'bun:test'
import { parse } from 'yaml'
import { tools, yamlEntryWriter } from '../support/yaml-entry.ts'

const write = yamlEntryWriter()

const block = `extensions:
  "tools":
    enabled: true
    type: "stdio"
    cmd: "node"
    args:
      - "tools.js"
`

test('escapes C1, line separator and other raw controls and keeps the argument exact', () => {
  const args = [
    'a\u0080b',
    'c\u0085d',
    'e\u2028f',
    'g\u2029h',
    'i\u007fj',
    'k\tl',
    'o\u0001p\u001bq\rr',
  ]

  const entry = { ...tools, args }
  const next = { ...tools, args: [...args, 'm\u009fn'] }

  const added = write('GOOSE_MODEL: gpt\n', entry)
  const replaced = write(added, next, entry)

  for (const text of [added, replaced]) {
    expect(text).not.toMatch(
      /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/,
    )

    expect(text).toContain('"a\\x80b"')
    expect(text).toContain('"c\\x85d"')
    expect(text).toContain('"e\\u2028f"')
    expect(text).toContain('"g\\u2029h"')
    expect(text).toContain('"i\\x7fj"')
    expect(text).toContain('"k\\tl"')
    expect(text).toContain('"o\\x01p\\eq\\rr"')
  }

  expect(parse(added).extensions.tools).toEqual(entry)
  expect(parse(replaced).extensions.tools).toEqual(next)
  expect(replaced).toContain('"m\\x9fn"')

  expect(write(replaced, undefined, next)).toBe(
    'GOOSE_MODEL: gpt\nextensions: {}\n',
  )
})

test('keeps a comment that follows {} on its own line', () => {
  const text = 'extensions:\n  {} # keep team note\nGOOSE_MODEL: gpt\n'
  const added = write(text, tools)

  expect(added).toBe(
    `extensions:\n  # keep team note\n${block.slice(12)}GOOSE_MODEL: gpt\n`,
  )

  const removed = write(added, undefined, tools)
  expect(removed).toContain('# keep team note')
  expect(parse(removed)).toEqual({ extensions: {}, GOOSE_MODEL: 'gpt' })
})

test('adds to a {} file as a block mapping and removes back to the same bytes', () => {
  for (const text of ['{}\n', '{}']) {
    const added = write(text, tools)
    const ending = text.endsWith('\n') ? '' : '\n'
    expect(added + ending).toBe(block)
    expect(write(added, undefined, tools)).toBe(text)
  }

  const commented = write('{} # settings\n', tools)
  expect(commented).toBe(`# settings\n${block}`)
  expect(write(commented, undefined, tools)).toBe('# settings\n{}\n')
})

test('removes comments indented under the entry and keeps one at the section indent', () => {
  const text = `extensions:
  other:
    cmd: other
${block.slice(12)}    # about tools
      # deeper note
  # about the next entry
# about GOOSE_MODEL
GOOSE_MODEL: gpt
`

  expect(write(text, undefined, tools)).toBe(`extensions:
  other:
    cmd: other
  # about the next entry
# about GOOSE_MODEL
GOOSE_MODEL: gpt
`)
})
