import { expect, test } from 'bun:test'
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

test('matches headings after NFC, collapsed whitespace and case folding', () => {
  expect(sectionKey('  Spacing \t within  FUNCTIONS ')).toBe(
    sectionKey('spacing within functions'),
  )

  expect(sectionKey('Cafe\u0301')).toBe(sectionKey('Café'))
  expect(sectionKey('Straße')).toBe(sectionKey('STRASSE'))
  expect(sectionKey('Examples')).not.toBe(sectionKey('Example'))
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
