import { afterEach, expect, test } from 'bun:test'
import { guidanceDigest } from '../../src/lock/index.ts'
import { fixture, put, read, removeFixtures, run } from '../support/scopes.ts'

afterEach(removeFixtures)

const markdown = [
  '# Review',
  '',
  'Intro.',
  '',
  '## Checks',
  '',
  'Run the checks.',
  '',
  '## Examples',
  '',
  'First example.',
  '',
  '## Examples',
  '',
  'Second example.',
  '',
  '## Quote "and" --> end',
  '',
  'Last.',
  '',
].join('\n')

function project(disabled?: unknown, scoped?: unknown) {
  const cwd = fixture()
  put(cwd, 'team/review/1.0.0.md', markdown)
  put(cwd, 'apps/web/placeholder', '')
  const pin = { version: '1.0.0', sha256: guidanceDigest(markdown) }

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      sources: { team: './team' },
      packs: { 'team/review': pin },
      ...(disabled === undefined
        ? {}
        : { disabled: { 'team/review': disabled } }),
      scopes: {
        'apps/web': {
          packs: { 'team/review': pin },
          ...(scoped === undefined
            ? {}
            : { disabled: { 'team/review': scoped } }),
        },
      },
    }),
  )

  const synced = run(cwd, 'sync')

  expect(synced.code).toBe(0)
  expect(synced.stderr).not.toContain('Disabled section')

  return cwd
}

const managed = (text: string) =>
  text.slice(text.indexOf('<!-- pack:'), text.indexOf('<!-- atlas:end'))

test('leaves disabled sections out and lists them after the pack marker', () => {
  const plain = project()
  const cwd = project(['checks', { heading: 'Examples', occurrence: 2 }])

  expect(managed(read(cwd, 'AGENTS.md'))).toBe(
    [
      '<!-- pack: team/review@1.0.0 -->',
      '<!-- disabled: "Checks", "Examples" (2) -->',
      '',
      '# Review',
      '',
      'Intro.',
      '',
      '## Examples',
      '',
      'First example.',
      '',
      '## Quote "and" --> end',
      '',
      'Last.',
      '',
    ].join('\n'),
  )

  expect(read(cwd, 'atlas.lock.json')).toBe(read(plain, 'atlas.lock.json'))

  expect(read(cwd, 'apps/web/AGENTS.md')).toBe(
    read(plain, 'apps/web/AGENTS.md'),
  )

  expect(run(cwd, 'doctor').code).toBe(0)
  expect(run(cwd, 'sync').stdout).toContain('Guidance is up to date.')
})

test('drops the blank lines before a disabled last section', () => {
  const cwd = project(['Quote "and" --> end'])
  const text = managed(read(cwd, 'AGENTS.md'))

  expect(text).toStartWith(
    '<!-- pack: team/review@1.0.0 -->\n<!-- disabled: "Quote \\"and\\" -\\u002d> end" -->\n\n',
  )

  expect(text).toEndWith('Second example.\n')
  expect(text).not.toContain('Last.')
})

test('keeps the intro when every section is disabled', () => {
  const cwd = project(undefined, [
    'Checks',
    { heading: 'Examples', occurrence: 1 },
    { heading: 'Examples', occurrence: 2 },
    'Quote "and" --> end',
  ])

  expect(managed(read(cwd, 'apps/web/AGENTS.md'))).toBe(
    '<!-- pack: team/review@1.0.0 -->\n' +
      '<!-- disabled: "Checks", "Examples" (1), "Examples" (2), "Quote \\"and\\" -\\u002d> end" -->\n\n' +
      '# Review\n\nIntro.\n',
  )

  expect(read(project(), 'AGENTS.md')).toBe(read(cwd, 'AGENTS.md'))
})

test('renders a stale or ambiguous entry and leaves the comment out', () => {
  const plain = project()
  const cwd = fixture()

  for (const file of ['atlas.json', 'team/review/1.0.0.md'])
    put(cwd, file, read(plain, file))

  const manifest = JSON.parse(read(cwd, 'atlas.json'))
  manifest.disabled = { 'team/review': ['Examples', 'Gone'] }
  put(cwd, 'apps/web/placeholder', '')
  put(cwd, 'atlas.json', JSON.stringify(manifest))

  expect(run(cwd, 'sync').code).toBe(0)
  expect(read(cwd, 'AGENTS.md')).toBe(read(plain, 'AGENTS.md'))
})

test('filters a personal profile', () => {
  const home = fixture()
  put(home, '.atlas/rules/personal.md', '# Personal\n')

  put(
    home,
    '.atlas/atlas.json',
    JSON.stringify({
      schema: 2,
      hosts: ['codex'],
      packs: { core: '1.2.0' },
      disabled: { core: ['Spacing within functions'] },
    }),
  )

  expect(run(home, 'sync', '--scope', 'user', '--home', home).code).toBe(0)

  const text = read(home, '.codex/AGENTS.md')

  expect(text).toContain(
    '<!-- pack: core@1.2.0 -->\n<!-- disabled: "Spacing within functions" -->\n\n# Core',
  )

  expect(text).not.toContain('## Spacing within functions')
  expect(run(home, 'doctor', '--scope', 'user', '--home', home).code).toBe(0)
})

test('keeps CRLF line endings in a file with disabled sections', () => {
  const cwd = project(['Checks'])
  const crlf = read(cwd, 'AGENTS.md').replaceAll('\n', '\r\n')
  put(cwd, 'AGENTS.md', crlf)

  const synced = run(cwd, 'sync')

  expect(synced.code).toBe(0)
  expect(synced.stdout).toContain('Guidance is up to date.')
  expect(read(cwd, 'AGENTS.md')).toBe(crlf)
  expect(run(cwd, 'doctor').code).toBe(0)
})
