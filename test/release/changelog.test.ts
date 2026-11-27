import { expect, test } from 'bun:test'
import { releaseNotes } from '../../scripts/release/changelog.ts'

test('accepts plain and dated version headings', () => {
  const changelog =
    '## [1.2.3] - 2026-11-27\r\n\r\nDated.\r\n## [1.2.2]\r\nPlain.'

  expect(releaseNotes(changelog, '1.2.3')).toBe('Dated.')
  expect(releaseNotes(changelog, '1.2.2')).toBe('Plain.')
  expect(releaseNotes('## [1.2.3] - tomorrow\nInvalid.', '1.2.3')).toBe('')
})

test('ignores headings inside backtick and tilde fences', () => {
  const example = [
    '~~~md',
    '## [1.2.2]',
    '~~~',
    '````md',
    '```',
    '## Other',
    '````',
  ].join('\n')

  const changelog = [
    '```',
    '## [1.2.3]',
    '```',
    '## [1.2.3]',
    example,
    '## [1.2.2]',
    'Previous.',
  ].join('\n')

  expect(releaseNotes(changelog, '1.2.3')).toBe(example)
})

test('omits trailing link references and keeps references inside the section', () => {
  const notes = 'Read [docs].\n\n[docs]: /docs\n\nMore notes.'
  const changelog = `## [1.2.3]\n${notes}\n\n[1.2.3]: /compare\n[1.2.2]: /tag\n`

  expect(releaseNotes(changelog, '1.2.3')).toBe(notes)
})
