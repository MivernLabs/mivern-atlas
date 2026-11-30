import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { guidanceDigest } from '../../../src/lock/index.ts'
import { fixture, put, removeFixtures, run } from '../../support/scopes.ts'
import { rules, view } from './support.ts'

afterEach(removeFixtures)

const review = [
  '# Review',
  '',
  '## Checks',
  '',
  'Run the checks.',
  '',
  '## Examples',
  '',
  'First.',
  '',
  '## Examples',
  '',
  'Second.',
  '',
  '## Notes',
  '',
  'Notes.',
  '',
].join('\n')

function project(disabled: unknown, markdown = review) {
  const cwd = fixture()
  put(cwd, 'team/review/1.0.0.md', markdown)

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      sources: { team: './team' },
      packs: {
        'team/review': { version: '1.0.0', sha256: guidanceDigest(markdown) },
      },
      disabled: { 'team/review': disabled },
    }),
  )

  expect(run(cwd, 'sync').code).toBe(0)

  return cwd
}

test('marks disabled sections and counts only rendered bytes', () => {
  const cwd = project(['Checks', { heading: 'Examples', occurrence: 2 }])
  const json = view(cwd)
  const [pack] = json.items

  if (pack?.kind !== 'pack') throw new Error('Expected the pack.')

  expect(
    pack.sections.map(({ heading, occurrence, enabled }) => ({
      heading,
      occurrence,
      enabled,
    })),
  ).toEqual([
    { heading: 'Checks', occurrence: undefined, enabled: false },
    { heading: 'Examples', occurrence: 1, enabled: true },
    { heading: 'Examples', occurrence: 2, enabled: false },
    { heading: 'Notes', occurrence: undefined, enabled: true },
  ])

  expect(pack.sections[0]!.bytes).toBe(
    Buffer.byteLength('## Checks\n\nRun the checks.\n\n'),
  )

  const rendered = pack.sections
    .filter(({ enabled }) => enabled)
    .reduce((sum, { bytes }) => sum + bytes, 0)

  expect(rendered + pack.overheadBytes).toBe(pack.bytes)

  expect(json.file.bytes).toBe(readFileSync(join(cwd, 'AGENTS.md')).length)

  expect(json.budgets.map(({ bytes }) => bytes)).toEqual([
    json.file.bytes,
    json.file.bytes,
  ])

  const { stdout } = rules(cwd, [])

  expect(stdout).toMatch(/◯ Checks +\d+ not counted\n/)
  expect(stdout).toMatch(/✓ Examples +\d+\n/)
  expect(stdout).toMatch(/◯ Examples +\d+ not counted\n/)
  expect(stdout).toMatch(/✓ Notes +\d+\n/)
  expect(stdout).not.toContain(' more')
})

test('shows disabled headings beyond the first three enabled sections', () => {
  const markdown = review.replace(
    '## Notes',
    '## Appendix\n\nMore.\n\n## Notes',
  )

  const cwd = project(['Notes'], markdown)
  const { stdout } = rules(cwd, [])

  expect(stdout).toMatch(/◯ Notes +\d+ not counted\n/)
  expect(stdout).not.toContain('Appendix')
  expect(stdout).toContain('... 1 more\n')
  expect(stdout).not.toContain('1 disabled')
})

test('marks disabled sections in a scope view', () => {
  const cwd = fixture()
  put(cwd, 'apps/web/placeholder', '')

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      packs: {},
      scopes: {
        'apps/web': {
          packs: { react: '1.0.0' },
          disabled: { react: ['Remote data'] },
        },
      },
    }),
  )

  expect(run(cwd, 'sync').code).toBe(0)

  const [pack] = view(cwd, '--path', 'apps/web').items

  if (pack?.kind !== 'pack') throw new Error('Expected the pack.')

  expect(
    pack.sections.map(({ heading, enabled }) => [heading, enabled]),
  ).toEqual([
    ['Remote data', false],
    ['Components and hooks', true],
    ['Safety and browser review', true],
  ])
})

test('escapes hidden characters in section headings in the text view', () => {
  const markdown =
    '# Review\n\n## Safe\u202etxt.exe\n\nOne.\n\n## Zero\u200bwidth\n\nTwo.\n'

  const cwd = fixture()
  put(cwd, 'team/review/1.0.0.md', markdown)

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      sources: { team: './team' },
      packs: {
        'team/review': { version: '1.0.0', sha256: guidanceDigest(markdown) },
      },
    }),
  )

  const { stdout } = rules(cwd, [])

  expect(stdout).toContain('Safe\\u202etxt.exe')
  expect(stdout).toContain('Zero\\u200bwidth')
  expect(stdout).not.toMatch(/[\u200b\u202e]/)

  const [pack] = view(cwd).items

  if (pack?.kind !== 'pack') throw new Error('Expected the pack.')

  expect(pack.sections.map(({ heading }) => heading)).toEqual([
    'Safe\u202etxt.exe',
    'Zero\u200bwidth',
  ])
})
