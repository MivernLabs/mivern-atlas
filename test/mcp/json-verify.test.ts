import { expect, test } from 'bun:test'
import {
  applyByteSplices,
  utf8ByteRange,
} from '../../src/mcp-management/json-edit.ts'
import { jsonObjectProperties } from '../../src/mcp-management/json-scan.ts'
import { verifyEditedJson } from '../../src/mcp-management/json-verify.ts'

test('verifyEditedJson rejects invalid UTF-8 bytes even when lenient decoding matches the expected string', () => {
  const text = '{"mcpServers":{"tools":{"command":"node","args":["a"]}}}\n'
  const before = Buffer.from(text, 'utf8')
  const start = text.indexOf('{"command"')
  const end = text.indexOf('}}') + 1

  const prefix = before.subarray(0, utf8ByteRange(text, start, end).start)
  const suffix = before.subarray(utf8ByteRange(text, start, end).end)

  // Raw 0xff would decode leniently to U+FFFD under Buffer.toString('utf8').
  const invalidEntry = Buffer.concat([
    Buffer.from('{"command":"node","args":["', 'utf8'),
    Buffer.from([0xff]),
    Buffer.from('"]}', 'utf8'),
  ])

  const next = Buffer.concat([prefix, invalidEntry, suffix])

  expect(() =>
    verifyEditedJson({
      before,
      text,
      next,
      edited: {
        kind: 'replace',
        start,
        end,
        steps: [
          [{ start, end, replacement: '{"command":"node","args":["\uFFFD"]}' }],
        ],
      },
      doc: { mcpServers: { tools: { command: 'node', args: ['a'] } } },
      servers: { tools: { command: 'node', args: ['a'] } },
      name: 'tools',
      expectedEntry: { command: 'node', args: ['\uFFFD'] },
      format: 'json-comments-no-trailing-commas',
      rejectDuplicates: true,
    }),
  ).toThrow('The entry changed during sync.')
})

test('utf8ByteRange, applyByteSplices, and verifyEditedJson preserve boundaries right after multibyte characters', () => {
  const text = '{"note":"é 😀","mcpServers":{"tools":{"command":"old"}}}\n'
  const before = Buffer.from(text, 'utf8')
  const boundary = text.indexOf(',"mcpServers"')
  const start = text.indexOf('{"command":"old"}')
  const end = start + '{"command":"old"}'.length

  // Boundary sits immediately after the 4-byte emoji inside "é 😀".
  expect(utf8ByteRange(text, 0, boundary).end).toBe(
    Buffer.byteLength('{"note":"é 😀"', 'utf8'),
  )

  const replacement = '{"command":"new"}'
  const splices = [{ start, end, replacement }]
  const next = applyByteSplices(before, text, splices)

  expect(next.toString('utf8')).toBe(
    '{"note":"é 😀","mcpServers":{"tools":{"command":"new"}}}\n',
  )

  expect(() =>
    verifyEditedJson({
      before,
      text,
      next,
      edited: { kind: 'replace', start, end, steps: [splices] },
      doc: { note: 'é 😀', mcpServers: { tools: { command: 'old' } } },
      servers: { tools: { command: 'old' } },
      name: 'tools',
      expectedEntry: { command: 'new' },
      format: 'json-comments-no-trailing-commas',
      rejectDuplicates: true,
    }),
  ).not.toThrow()

  // Mutating a byte inside the preceding multibyte string must fail verification.
  const corrupted = Buffer.from(next)
  corrupted[utf8ByteRange(text, 0, boundary).end - 2] = 0x20

  expect(() =>
    verifyEditedJson({
      before,
      text,
      next: corrupted,
      edited: { kind: 'replace', start, end, steps: [splices] },
      doc: { note: 'é 😀', mcpServers: { tools: { command: 'old' } } },
      servers: { tools: { command: 'old' } },
      name: 'tools',
      expectedEntry: { command: 'new' },
      format: 'json-comments-no-trailing-commas',
      rejectDuplicates: true,
    }),
  ).toThrow('The entry changed during sync.')
})

test('verifyEditedJson rejects a single remove splice that swallows a standalone comment before a comma', () => {
  const text = [
    '{',
    '  "mcpServers": {',
    '    "first": { "command": "a" }',
    '    // keep standalone comment',
    '    ,',
    '    "second": { "command": "b" }',
    '  }',
    '}',
    '',
  ].join('\n')

  const before = Buffer.from(text, 'utf8')
  const serversStart = text.indexOf('{', text.indexOf('"mcpServers"'))
  const serversObj = jsonObjectProperties(text, serversStart)
  const first = serversObj?.properties[0]

  if (
    serversObj === undefined ||
    first === undefined ||
    first.commaAfter === undefined
  )
    throw new Error('Expected test fixture to parse')

  const badSplice = [
    {
      start: text.indexOf('    "first"'),
      end: first.commaAfter + 2,
      replacement: '',
    },
  ]

  const next = applyByteSplices(before, text, badSplice)

  expect(() =>
    verifyEditedJson({
      before,
      text,
      next,
      edited: {
        kind: 'remove',
        containerStart: serversStart,
        containerClose: serversObj.close,
        soleProperty: false,
        target: first,
        splices: badSplice,
      },
      doc: {
        mcpServers: { first: { command: 'a' }, second: { command: 'b' } },
      },
      servers: { first: { command: 'a' }, second: { command: 'b' } },
      name: 'first',
      expectedEntry: undefined,
      format: 'json-comments-no-trailing-commas',
      rejectDuplicates: true,
    }),
  ).toThrow('The entry changed during sync.')
})
