import { expect, test } from 'bun:test'
import {
  packToggles,
  quoteHeading,
  renderedSections,
} from '../../src/guidance/index.ts'
import { disabledComment } from '../../src/guidance/filtered-pack.ts'

function removal(markdown: string, entries: string[]) {
  const toggles = packToggles(markdown, entries)
  const { intro, sections } = renderedSections(toggles)
  const kept = sections.filter(({ enabled }) => enabled)

  return {
    safe: toggles.removal?.safe,
    body: intro + kept.map(({ text }) => text).join(''),
    parts: [intro, ...kept.map(({ text }) => text)],
  }
}

test.each([
  [
    'a setext heading after a paragraph',
    '## Keep\nKeep this paragraph.\n## Skip\nSetext\n------\nBody.\n',
    ['Skip'],
  ],
  [
    'a setext heading after a list',
    '# Pack\n- item\n## Skip\nTitle\n---\nBody.\n',
    ['Skip'],
  ],
  [
    'a setext heading after a block quote',
    '> quote\n## Skip\nTitle\n---\n## Last\nEnd.\n',
    ['Skip'],
  ],
  [
    'several dropped sections',
    'Intro\n## A\none\n## B\ntwo\n## C\nthree\nNext\n---\nfour\n',
    ['A', 'C'],
  ],
])(
  'keeps the structure of kept sections around %s',
  (_case, markdown, entries) => {
    const { safe, body, parts } = removal(markdown, entries)

    expect(safe).toBe(true)

    expect(Bun.markdown.html(body)).toBe(
      parts.map((text) => Bun.markdown.html(text)).join(''),
    )
  },
)

test('removes a section when a kept link uses a kept definition', () => {
  const { safe, body } = removal(
    '## Keep\n\nSee [ref].\n\n## Skip\n\nGone.\n\n## Defs\n\n[ref]: https://example.com\n',
    ['Skip'],
  )

  expect(safe).toBe(true)
  expect(Bun.markdown.html(body)).toContain('<a href="https://example.com">')
})

test('keeps trailing spaces in a kept code block at the end of the pack', () => {
  const { safe, body } = removal('## Keep\n\n    code  \n## Skip\nBody\n', [
    'Skip',
  ])

  expect(safe).toBe(true)
  expect(body).toBe('## Keep\n\n    code  ')
})

test.each([
  [
    'a heading that would join a list',
    '## Keep\n- item\n## Skip\n  ## Later\nBody.\n',
  ],
  [
    'a link whose first definition is in a dropped section',
    '## Skip\nSee [docs].\n\n[docs]: https://old.example/ok\n\n## Usage\nRead [docs] first.\n\n[docs]: https://other.example/\n',
  ],
  [
    'a link after a dropped section with an open fence',
    '## Keep\n\nRead [docs].\n\n[docs]: https://example.com\n\n## Skip\n\n```\nopen fence\n',
  ],
  [
    'a link definition in a dropped section',
    '## Keep\n\nSee [ref].\n\n## Skip\n\n[ref]: https://example.com\n',
  ],
])(
  'renders the whole pack when removing would change %s',
  (_case, markdown) => {
    const toggles = packToggles(markdown, ['Skip'])
    const { sections } = renderedSections(toggles)

    expect(toggles.removal?.safe).toBe(false)
    expect(sections.every(({ enabled }) => enabled)).toBe(true)
  },
)

test('disables every section of a pack without an intro', () => {
  const { safe, body } = removal('## A\n\nOne.\n\n## B\n\nTwo.\n', ['A', 'B'])

  expect(safe).toBe(true)
  expect(body).toBe('')
})

test('quotes headings with hidden characters as escapes', () => {
  const heading =
    'Quote " back\\slash -- end --> \u0085\u2028\u2029\u007f\u200b\u202e\u2066\ufeff'

  expect(quoteHeading(heading)).toBe(
    '"Quote \\" back\\\\slash -\\u002d end -\\u002d> \\u0085\\u2028\\u2029\\u007f\\u200b\\u202e\\u2066\\ufeff"',
  )

  const comment = disabledComment([
    { heading, occurrence: undefined, text: '' },
    { heading: 'Examples', occurrence: 2, text: '' },
  ])

  expect(comment).toBe(
    `<!-- disabled: ${quoteHeading(heading)}, "Examples" (2) -->`,
  )

  expect(comment.slice(4, -3)).not.toContain('--')

  expect(comment).not.toMatch(
    /[\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/,
  )
})

test('escapes soft hyphens, the Arabic letter mark and invisible operators', () => {
  expect(quoteHeading('a\u00adb\u061cc\u2060d\u2064e')).toBe(
    '"a\\u00adb\\u061cc\\u2060d\\u2064e"',
  )
})
