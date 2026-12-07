import { expect, test } from 'bun:test'
import {
  jsonObjectProperties,
  jsonRootObjectStart,
} from '../../src/mcp-management/json-scan.ts'
import { jsonPropertySpan } from '../../src/mcp-management/json-span.ts'

const long = 'x'.repeat(3_000_000)

test.each([
  {
    location: 'in the owned value',
    prefix: '{"tools":',
    value: JSON.stringify({ args: [long] }),
    suffix: '}',
  },
  {
    location: 'in the preceding sibling',
    prefix: JSON.stringify({ sibling: long }).slice(0, -1) + ',"tools":',
    value: '{}',
    suffix: '}',
  },
  {
    location: 'in the following sibling',
    prefix: '{"tools":',
    value: '{}',
    suffix: ',"sibling":' + JSON.stringify(long) + '}',
  },
  {
    location: 'between duplicate keys',
    prefix: '{"tools":null,"sibling":' + JSON.stringify(long) + ',"tools":',
    value: '{}',
    suffix: '}',
  },
])(
  'finds the effective span with a 3 MB string $location',
  ({ prefix, value, suffix }) => {
    expect(jsonPropertySpan(prefix + value + suffix, 0, 'tools')).toEqual({
      start: prefix.length,
      end: prefix.length + value.length,
    })
  },
)

test('skips escaped quotes and backslashes inside nested arrays and objects', () => {
  const value = JSON.stringify({ args: ['\\', '\\"', '\n', '” } ] , :'] })
  const prefix = '{"sibling":[{"tools":{"args":["]}"]}}, false], "tools" : '

  expect(
    jsonPropertySpan(prefix + value + ', "after":null}', 0, 'tools'),
  ).toEqual({
    start: prefix.length,
    end: prefix.length + value.length,
  })
})

test('matches escaped keys and finds values in an object at a nonzero offset', () => {
  const prefix = '{"mcpServers": {"tools":null,"\\u0074ools": '
  const servers = prefix.lastIndexOf('{')

  expect(jsonPropertySpan(prefix + 'false}}', servers, 'tools')).toEqual({
    start: prefix.length,
    end: prefix.length + 'false'.length,
  })
})

test.each([
  '{"tools":"abc',
  '{"tools": {"args": [1, 2]',
  '{"tools": true',
  '{"tools": {}, "sibling": "unterminated',
  '{"tools": {}, "sibling": {"x": []}',
  '{"tools": {} /* unterminated',
])('rejects an incomplete object %s', (text) => {
  expect(jsonPropertySpan(text, 0, 'tools')).toBeUndefined()
})

test('skips line and block comments including braces and quotes inside comments', () => {
  const text = [
    '// leading comment with { and "',
    '/* block comment with } and " */',
    '{',
    '  "other": {',
    '    // comment with } ] " inside object',
    '    "count": 42/* trailing primitive comment */',
    '  },',
    '  /* before tools */ "tools" /* after key */ : /* before val */ {"command": "node"}',
    '}',
  ].join('\n')

  const rootStart = jsonRootObjectStart(text)
  expect(rootStart).toBeDefined()

  if (rootStart === undefined) throw new Error('Expected root object start.')

  const root = jsonObjectProperties(text, rootStart)
  expect(root?.properties.map((p) => p.name)).toEqual(['other', 'tools'])
  expect(root?.properties[0]?.commaAfter).toBeDefined()
  expect(root?.properties[1]?.commaBefore).toBe(root?.properties[0]?.commaAfter)

  const span = jsonPropertySpan(text, rootStart, 'tools')
  expect(span).toBeDefined()

  if (span === undefined) throw new Error('Expected tools property span.')

  expect(text.slice(span.start, span.end)).toBe('{"command": "node"}')
})
