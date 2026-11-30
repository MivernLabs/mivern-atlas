import { expect, spyOn, test } from 'bun:test'
import { packSections, sectionKey } from '../../src/guidance/index.ts'

function renderedHeadings(markdown: string): string[] {
  const headings: string[] = []

  Bun.markdown.render(markdown, {
    heading: (children, { level }) => {
      if (level === 2) headings.push(children)

      return ''
    },
  })

  return headings
}

function headings(markdown: string) {
  return packSections(markdown).flatMap(({ heading }) =>
    heading === undefined ? [] : [heading],
  )
}

test.each([
  ['a comment opened in a list item', '- item\n  <!-- note\n## X\n-->\n'],
  ['a fence opened in a list item', '- item\n  ```\n## X\n```\n'],
  ['a details block with a blank line', '<details>\n\n## X\n</details>\n'],
])('finds the heading after %s, as Bun does', (_case, markdown) => {
  expect(renderedHeadings(markdown)).toEqual(['X'])
  expect(headings(markdown)).toEqual(['X'])
})

test.each([
  ['script', '<script>\n## X\n</script>\n'],
  ['pre', '<pre>\n## X\n</pre>\n'],
  ['div', '<div>\n## X\n</div>\n'],
  ['details', '<details>\n## X\n</details>\n'],
  ['processing instruction', '<?php\n## X\n?>\n'],
  ['declaration', '<!DOCTYPE\n## X\n>\n'],
  ['CDATA', '<![CDATA[\n## X\n]]>\n'],
  ['comment', '<!--\n## X\n-->\n'],
  ['tilde fence', '~~~\n## X\n~~~\n'],
])('skips a heading inside a %s block, as Bun does', (_case, markdown) => {
  expect(renderedHeadings(markdown)).toEqual([])

  expect(packSections(markdown)).toEqual([
    { heading: undefined, text: markdown },
  ])
})

test('starts a setext section at its paragraph and keeps the bytes', () => {
  const markdown = '# Pack\n\nIntro.\n\nFirst line\nsecond line\n---\n\nBody.\n'

  expect(renderedHeadings(markdown)).toEqual(['First line\nsecond line'])

  expect(packSections(markdown)).toEqual([
    { heading: undefined, text: '# Pack\n\nIntro.\n\n' },
    {
      heading: 'First line second line',
      text: 'First line\nsecond line\n---\n\nBody.\n',
    },
  ])
})

test('treats a dash line after a blank line as a thematic break', () => {
  const markdown = 'Text.\n\n---\n\n## After\n'

  expect(headings(markdown)).toEqual(['After'])
})

test('resolves backslash escapes outside code spans', () => {
  expect(headings('## \\# Hash `a\\*b` \\*\n')).toEqual(['# Hash `a\\*b` *'])
  expect(headings('## A \\#\n')).toEqual(['A #'])
  expect(headings('## Tick \\` and ``x\\`` \n')).toEqual(['Tick ` and ``x\\``'])
})

test('drops closing sequences and keeps empty headings', () => {
  expect(headings('## A ##\n\n##\n\n## ###\n')).toEqual(['A', '', ''])
})

test('keeps CRLF bytes in each section', () => {
  const markdown = 'Intro\r\n\r\n## A\r\nBody\r\n\r\n## B\r\n'

  expect(packSections(markdown)).toEqual([
    { heading: undefined, text: 'Intro\r\n\r\n' },
    { heading: 'A', text: '## A\r\nBody\r\n\r\n' },
    { heading: 'B', text: '## B\r\n' },
  ])
})

test.each([
  ['NFD and NFC', 'Cafe\u0301', 'Café'],
  [
    'spacing and case',
    '  Spacing \t within  FUNCTIONS ',
    'spacing within functions',
  ],
  ['sharp s', 'Straße', 'STRASSE'],
  ['final sigma', 'ΟΔΟΣ', 'οδος'],
  ['final and medial sigma', 'οδός', 'οδόσ'],
])('matches headings that differ only by %s', (_case, a, b) => {
  expect(sectionKey(a)).toBe(sectionKey(b))
})

test.each([
  ['dotless i and I', 'Fıle', 'File'],
  ['dotted I and i', 'İd', 'id'],
  ['a plural', 'Examples', 'Example'],
])('keeps apart headings that differ by %s', (_case, a, b) => {
  expect(sectionKey(a)).not.toBe(sectionKey(b))
})

test.each([
  ['a list item', '- a\n  ## X\n'],
  ['a block quote', '> ## X\n'],
  ['a list item setext heading', '- a\n  ---\n'],
])('keeps a heading inside %s in its section', (_case, markdown) => {
  expect(renderedHeadings(markdown).length).toBe(1)

  expect(packSections(markdown)).toEqual([
    { heading: undefined, text: markdown },
  ])
})

test('ignores NUL in raw HTML', () => {
  const markdown = '<div>\0' + '0\0</div>\n\n## X\n'

  expect(headings(markdown)).toEqual(['X'])
})

function expectExactSplit(markdown: string) {
  const sections = packSections(markdown)

  expect(sections.map(({ text }) => text).join('')).toBe(markdown)
  expect(sections.slice(1).every(({ text }) => text !== '')).toBe(true)

  return sections
}

test.each([
  ['two', 'a&#10;&#10;b\n---\n\nBody\n'],
  ['five', 'a&#10;&#10;&#10;&#10;&#10;b\n---\n\nBody\n'],
])(
  'finds a setext start from source lines with %s character references',
  (_case, markdown) => {
    expect(expectExactSplit(markdown)).toEqual([
      { heading: markdown.split('\n')[0], text: markdown },
    ])
  },
)

test('keeps a setext heading with hex references in its own section', () => {
  const markdown = '## First\n\nKeep me.\n\na&#x0a;&#x0a;b\n---\n\nBody\n'

  expect(expectExactSplit(markdown)).toEqual([
    { heading: 'First', text: '## First\n\nKeep me.\n\n' },
    { heading: 'a&#x0a;&#x0a;b', text: 'a&#x0a;&#x0a;b\n---\n\nBody\n' },
  ])
})

test('starts a setext heading after a closed block on the line before', () => {
  const markdown = '<!-- note -->\nTitle\n---\n\n```\ncode\n```\nOther\n---\n'

  expect(renderedHeadings(markdown)).toEqual(['Title', 'Other'])

  expect(expectExactSplit(markdown)).toEqual([
    { heading: undefined, text: '<!-- note -->\n' },
    { heading: 'Title', text: 'Title\n---\n\n```\ncode\n```\n' },
    { heading: 'Other', text: 'Other\n---\n' },
  ])
})

test('reads bare carriage returns as line endings, as Bun does', () => {
  const markdown = '# Sample\r\r## Checks\r\rRequired rule.\r'

  expect(renderedHeadings(markdown)).toEqual(['Checks'])

  expect(expectExactSplit(markdown)).toEqual([
    { heading: undefined, text: '# Sample\r\r' },
    { heading: 'Checks', text: '## Checks\r\rRequired rule.\r' },
  ])
})

test('tells setext headings from thematic breaks between ATX headings', () => {
  const markdown =
    '## A\n\nText\n\n---\n\nTitle\n---\n\n- item\n  ---\n\n## B\n'

  // Bun also renders the list item's setext heading, inside the list.
  expect(renderedHeadings(markdown)).toEqual(['A', 'Title', 'item', 'B'])
  expect(headings(markdown)).toEqual(['A', 'Title', 'B'])
  expectExactSplit(markdown)
})

// Each shape repeats 2000 times. A parse that grows with the square of the
// pack reads hundreds of times the pack's length.
test.each([
  ['ATX headings', '## Heading\n\nBody text.\n', 2],
  ['one-line setext headings', 'a\n---\n', 2],
  ['two-line setext headings', 'a\nb\n---\n', 6],
  ['setext headings between thematic breaks', 'a\n---\n- b\n---\n', 6],
  ['setext headings after ATX headings', '## H\n\na\n---\n', 2],
])('parses %s in linear time', (_case, unit, factor) => {
  const markdown = unit.repeat(2000)
  const render = spyOn(Bun.markdown, 'render')

  try {
    const sections = expectExactSplit(markdown)

    expect(sections.length).toBeGreaterThanOrEqual(2000)

    const parsed = render.mock.calls.reduce(
      (sum, [text]) => sum + String(text).length,
      0,
    )

    expect(parsed).toBeLessThanOrEqual(factor * markdown.length + 1000)
  } finally {
    render.mockRestore()
  }
})

test.each([
  ['a reference to a marker', '## A\n## B\n## Name &#57344;0&#57345;\n## C\n'],
  ['a raw marker', '## A\uE000B\n## C\uE0010\uE001\n'],
  ['a line separator', '## A\u2028B\n## C\u2029D\n'],
])('keeps headings apart from markers with %s', (_case, markdown) => {
  const sections = expectExactSplit(markdown)
  const lines = markdown.split('\n').filter(Boolean)

  expect(sections.map(({ text }) => text.replace(/\n$/, ''))).toEqual(lines)

  expect(sections.map(({ heading }) => heading)).toEqual(
    lines.map((line) => line.slice(3)),
  )
})
