import { expect, test } from 'bun:test'
import { utf8ByteRange } from '../../src/mcp-management/json-edit.ts'
import {
  hasJsonComment,
  jsonObjectProperties,
  jsonRootObjectStart,
  sameLineCommentEnd,
} from '../../src/mcp-management/json-scan.ts'

test('utf8ByteRange handles 2-, 3-, and 4-byte characters at the start, middle, and end of a range', () => {
  const text = 'é-€-😀|é middle € mid 😀|tail'
  const buffer = Buffer.from(text, 'utf8')

  const cases = [
    // Multibyte at the start (2-byte é), middle (3-byte €), and end (4-byte 😀)
    { start: 0, end: text.indexOf('|') },
    { start: text.indexOf('é mid'), end: text.indexOf('|tail') },
    // Single 2-byte, 3-byte, and 4-byte characters
    { start: text.indexOf('é'), end: text.indexOf('é') + 'é'.length },
    { start: text.indexOf('€'), end: text.indexOf('€') + '€'.length },
    { start: text.indexOf('😀'), end: text.indexOf('😀') + '😀'.length },
    // Starts at 0 and ends at EOF
    { start: 0, end: text.length },
    { start: text.indexOf('😀|tail'), end: text.length },
  ]

  for (const { start, end } of cases) {
    const range = utf8ByteRange(text, start, end)

    expect(buffer.subarray(range.start, range.end).toString('utf8')).toBe(
      text.slice(start, end),
    )

    expect(range.start).toBe(Buffer.byteLength(text.slice(0, start), 'utf8'))
    expect(range.end).toBe(Buffer.byteLength(text.slice(0, end), 'utf8'))
  }
})

test('utf8ByteRange handles empty ranges at 0, after multibyte characters, and at EOF', () => {
  const text = 'é€😀'

  for (const offset of [0, 'é'.length, 'é€'.length, text.length]) {
    const range = utf8ByteRange(text, offset, offset)
    expect(range.start).toBe(range.end)
    expect(range.start).toBe(Buffer.byteLength(text.slice(0, offset), 'utf8'))
  }
})

test('utf8ByteRange and comment scanners handle line and block comments right before and after a range', () => {
  const text =
    '/* before */ {"a": "é€😀" /* after value */} // trailing\n{"b": 1}'

  const objStart = text.indexOf('{')
  const objEnd = text.indexOf('}') + 1
  const range = utf8ByteRange(text, objStart, objEnd)

  expect(
    Buffer.from(text, 'utf8').subarray(range.start, range.end).toString('utf8'),
  ).toBe('{"a": "é€😀" /* after value */}')

  expect(hasJsonComment(text.slice(0, objStart))).toBe(true)
  expect(hasJsonComment(text.slice(objStart, objEnd))).toBe(true)
  expect(sameLineCommentEnd(text, objEnd)).toBe(text.indexOf('\n'))

  const parsed = jsonObjectProperties(text, objStart)
  const first = parsed?.properties[0]
  expect(parsed?.properties).toHaveLength(1)
  expect(first?.name).toBe('a')

  expect(
    first === undefined
      ? undefined
      : text.slice(first.valueStart, first.valueEnd),
  ).toBe('"é€😀"')
})

test('comment scanners handle comments at EOF with no trailing newline', () => {
  const withLineEof = '{"a": 1} // eof comment'
  const withBlockEof = '{"a": 1} /* eof block */'
  const linePos = withLineEof.indexOf('}') + 1
  const blockPos = withBlockEof.indexOf('}') + 1

  expect(hasJsonComment(withLineEof)).toBe(true)
  expect(hasJsonComment(withBlockEof)).toBe(true)
  expect(sameLineCommentEnd(withLineEof, linePos)).toBe(withLineEof.length)
  expect(sameLineCommentEnd(withBlockEof, blockPos)).toBe(withBlockEof.length)

  expect(jsonRootObjectStart('/* leading */ {"a": 1} // trailing')).toBe(
    '/* leading */ '.length,
  )
})

test('comment scanners ignore comment markers inside strings', () => {
  const text =
    '{"url": "https://example.test/*not-a-comment*/", "escaped": "a \\"//\\" \\"/*\\" // still string"}'

  expect(hasJsonComment(text)).toBe(false)

  const parsed = jsonObjectProperties(text, 0)

  expect(parsed?.properties.map((property) => property.name)).toEqual([
    'url',
    'escaped',
  ])

  const valueStart = text.indexOf('"https://')
  expect(sameLineCommentEnd(text, valueStart)).toBe(valueStart)
})

test('comment scanners handle unterminated block comments safely', () => {
  const unterminated = '{"a": 1} /* unterminated'
  const afterObj = unterminated.indexOf('}') + 1

  expect(hasJsonComment(unterminated)).toBe(true)

  // Stops right before /* instead of consuming an unterminated block comment.
  expect(sameLineCommentEnd(unterminated, afterObj)).toBe(
    unterminated.indexOf('/*'),
  )

  expect(jsonObjectProperties('{ /* unterminated', 0)).toBeUndefined()
  expect(jsonRootObjectStart('/* unterminated')).toBeUndefined()
})

test('comment scanners handle CRLF line endings around line comments', () => {
  const text = [
    '{',
    '  // leading CRLF comment',
    '  "a": "é", // trailing CRLF comment',
    '  "b": "€" /* same-line block */',
    '}',
    '',
  ].join('\r\n')

  expect(hasJsonComment(text)).toBe(true)

  const parsed = jsonObjectProperties(text, 0)

  expect(parsed?.properties.map((property) => property.name)).toEqual([
    'a',
    'b',
  ])

  const comma = parsed?.properties[0]?.commaAfter ?? -1
  const afterLineComment = sameLineCommentEnd(text, comma + 1)
  expect(text.slice(afterLineComment, afterLineComment + 2)).toBe('\r\n')

  const secondValueEnd = parsed?.properties[1]?.valueEnd ?? -1
  const afterBlockComment = sameLineCommentEnd(text, secondValueEnd)
  expect(text.slice(afterBlockComment, afterBlockComment + 2)).toBe('\r\n')
})

test('sameLineCommentEnd keeps a block comment that the scan limit cuts through', () => {
  const text = '"a" /* note */ ,'
  const valueEnd = '"a"'.length
  const blockStart = text.indexOf('/*')
  const closeEnd = text.indexOf('*/') + 2

  expect(sameLineCommentEnd(text, valueEnd, closeEnd - 1)).toBe(blockStart)
  expect(sameLineCommentEnd(text, valueEnd, closeEnd)).toBe(closeEnd)
  expect(sameLineCommentEnd(text, valueEnd)).toBe(text.indexOf(','))
})
