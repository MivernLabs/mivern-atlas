import { afterEach, expect, test } from 'bun:test'
import { guidanceDigest } from '../../../src/lock/index.ts'
import { fixture, put, removeFixtures } from '../../support/scopes.ts'
import { rules, view } from './support.ts'

afterEach(removeFixtures)

test('matches Bun Markdown ATX headings and keeps skipped blocks in their original section', () => {
  const cwd = fixture()

  const intro = ['<!--', '## Hidden before a section', '-->', '', ''].join('\n')

  const visible = [
    '  ## Visible ##',
    '<!--',
    '## Hidden in a section',
    '-->',
    '```md',
    '## Hidden in backticks',
    '```',
    '~~~md',
    '## Hidden in tildes',
    '~~~',
    '',
    '',
  ].join('\n')

  const markdown = intro + visible + '##\n\n## ###'
  put(cwd, 'packs/review/1.0.0.md', markdown)

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      sources: { team: './packs' },
      packs: {
        'team/review': { version: '1.0.0', sha256: guidanceDigest(markdown) },
      },
    }),
  )

  const html = Bun.markdown.html(markdown).replace(/<!--[\s\S]*?-->/g, '')

  const renderedHeadings = [...html.matchAll(/<h2>(.*?)<\/h2>/g)].map(
    ([, heading]) => heading!,
  )

  expect(renderedHeadings).toEqual(['Visible', '', ''])

  const [pack] = view(cwd).items

  if (pack?.kind !== 'pack') throw new Error('Expected the sourced pack.')

  expect(pack.sections.map(({ heading }) => heading)).toEqual(renderedHeadings)

  expect(pack.sections.map(({ bytes }) => bytes)).toEqual([
    Buffer.byteLength(visible),
    Buffer.byteLength('##\n\n'),
    Buffer.byteLength('## ###'),
  ])

  expect(pack.overheadBytes).toBe(
    Buffer.byteLength('\n\n<!-- pack: team/review@1.0.0 -->\n\n' + intro),
  )

  expect(rules(cwd, []).stdout).toContain('(empty heading)')
})

test('labels a heading that holds only ANSI escapes as an empty heading', () => {
  const cwd = fixture()
  const markdown = '# Review\n\n## \x1b[31m\x1b[0m\n\nBody.\n'
  put(cwd, 'packs/review/1.0.0.md', markdown)

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      sources: { team: './packs' },
      packs: {
        'team/review': { version: '1.0.0', sha256: guidanceDigest(markdown) },
      },
    }),
  )

  const { stdout } = rules(cwd, [])

  expect(stdout).toContain('(empty heading)')
  expect(stdout).not.toContain('\x1b')
})
