import { expect, test } from 'bun:test'
import {
  filteredPack,
  packToggles,
  quoteHeading,
} from '../../src/guidance/index.ts'
import { disabledComment } from '../../src/guidance/filtered-pack.ts'

function filtered(markdown: string, entries: string[]) {
  const { intro, sections } = filteredPack(packToggles(markdown, entries))
  const kept = sections.filter(({ enabled }) => enabled)

  return { body: intro + kept.map(({ text }) => text).join(''), intro, kept }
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
    const { body, intro, kept } = filtered(markdown, entries)

    expect(Bun.markdown.html(body)).toBe(
      [intro, ...kept.map(({ text }) => text)]
        .map((text) => Bun.markdown.html(text))
        .join(''),
    )
  },
)

test('disables every section of a pack without an intro', () => {
  const markdown = '## A\n\nOne.\n\n## B\n\nTwo.\n'
  const { body, kept } = filtered(markdown, ['A', 'B'])

  expect(body).toBe('')
  expect(kept).toEqual([])
})

test('writes headings in the comment as escaped JSON strings', () => {
  const heading =
    'Quote " back\\slash -- end --> \u0085\u2028\u2029\u007f\u001b'

  expect(quoteHeading(heading)).toBe(
    '"Quote \\" back\\\\slash -- end --> \\u0085\\u2028\\u2029\\u007f\\u001b"',
  )

  const comment = disabledComment([
    { heading, occurrence: undefined, text: '' },
    { heading: 'Examples', occurrence: 2, text: '' },
  ])

  expect(comment).toBe(
    '<!-- disabled: "Quote \\" back\\\\slash -\\u002d end -\\u002d> \\u0085\\u2028\\u2029\\u007f\\u001b", "Examples" (2) -->',
  )

  expect(comment.slice(4, -3)).not.toContain('--')
  expect(comment).not.toMatch(/[\u007f-\u009f\u2028\u2029]/)
})
