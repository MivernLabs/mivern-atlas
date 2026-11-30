import { expect, test } from 'bun:test'
import { packSectionChanges } from '../../src/project/index.ts'

test('labels update sections with the parsed heading', () => {
  const before = '# Pack\n\nIntro.\n'

  const after =
    '# Pack\n\nIntro.\n\n##\n\nEmpty.\n\n## ###\n\nHashes.\n\n## A ##\n\nA.\n'

  expect(packSectionChanges(before, after)).toEqual({
    added: ['(empty heading)', '(empty heading)', 'A'],
    removed: [],
    changed: [],
  })
})

test('matches a heading that changed only in case or spacing', () => {
  expect(
    packSectionChanges(
      '## Spacing rules\n\nOld.\n',
      '##  spacing Rules\n\nNew.\n',
    ),
  ).toEqual({ added: [], removed: [], changed: ['spacing Rules'] })
})

test('reports no change between LF and CRLF copies of a pack', () => {
  const markdown = '# Pack\n\nIntro.\n\n## A\n\nBody.\n\n## B\n\nMore.\n'

  expect(
    packSectionChanges(markdown, markdown.replaceAll('\n', '\r\n')),
  ).toEqual({ added: [], removed: [], changed: [] })
})
