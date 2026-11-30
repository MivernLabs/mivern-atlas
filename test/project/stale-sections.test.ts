import { afterEach, expect, test } from 'bun:test'
import { guidanceDigest } from '../../src/lock/index.ts'
import { fixture, put, removeFixtures, run } from '../support/scopes.ts'

afterEach(removeFixtures)

const review = '# Review\n\n## Examples\n\nOne.\n\n## Examples\n\nTwo.\n'

function project(disabled: unknown, scoped: unknown) {
  const cwd = fixture()
  put(cwd, 'team/review/1.0.0.md', review)
  put(cwd, 'apps/web/placeholder', '')

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      sources: { team: './team' },
      packs: {
        core: '1.2.0',
        'team/review': { version: '1.0.0', sha256: guidanceDigest(review) },
      },
      disabled,
      scopes: { 'apps/web': { packs: { react: '1.0.0' }, disabled: scoped } },
    }),
  )

  return cwd
}

const stale = () =>
  project(
    {
      core: ['Spacing within funcs', 'Tests'],
      'team/review': ['Examples'],
    },
    { react: [{ heading: 'Remote data', occurrence: 2 }, 'Removed heading'] },
  )

const fromRoot = (pack: string) =>
  `Remove the entry from disabled["${pack}"] in atlas.json.`

const fromScope = (pack: string) =>
  `Remove the entry from scopes["apps/web"].disabled["${pack}"] in atlas.json.`

const expected = [
  {
    file: 'atlas.json',
    problem:
      'Disabled section "Spacing within funcs" is not in core@1.2.0. The closest heading in core@1.2.0 is "Spacing within functions".',
    action: fromRoot('core'),
  },
  {
    file: 'atlas.json',
    problem:
      'Disabled section "Examples" matches 2 sections in team/review@1.0.0, so Atlas renders both.',
    action: fromRoot('team/review'),
  },
  {
    file: 'apps/web',
    problem:
      'Disabled section "Remote data" (2) is not in react@1.0.0, which has 1 section with that heading.',
    action: fromScope('react'),
  },
  {
    file: 'apps/web',
    problem: 'Disabled section "Removed heading" is not in react@1.0.0.',
    action: fromScope('react'),
  },
]

test('sync warns on stderr about entries the pinned version cannot resolve', () => {
  const cwd = stale()
  const synced = run(cwd, 'sync')

  expect(synced.code).toBe(0)
  expect(synced.stdout).not.toContain('Disabled section')

  for (const { file, problem, action } of expected) {
    const scope = file === 'apps/web' ? 'apps/web: ' : ''

    expect(synced.stderr).toContain(`${scope}${problem} ${action}`)
  }

  expect(synced.stderr).not.toContain('"Tests"')
  expect(synced.stderr).not.toContain('atlas rules')
})

test('doctor warns per stale entry and names the list that holds it', () => {
  const cwd = stale()
  expect(run(cwd, 'sync').code).toBe(0)

  const doctor = run(cwd, 'doctor', '--json')
  expect(doctor.code).toBe(0)

  const rows = (
    JSON.parse(doctor.stdout) as {
      file: string
      level: string
      message: string
      action?: string
    }[]
  ).filter(({ message }) => message.includes('Disabled section'))

  expect(rows).toEqual(
    expected.map(({ file, problem, action }) => ({
      ok: true,
      file,
      level: 'warn',
      message: `${problem} ${action}`,
      action,
    })),
  )

  expect(run(cwd, 'doctor').stdout).toContain(`→ ${fromRoot('core')}`)
})

test('doctor passes one check per scope whose entries resolve', () => {
  const cwd = project(
    {
      core: ['Tests'],
      'team/review': [{ heading: 'examples', occurrence: 2 }],
    },
    { react: ['Remote data'] },
  )

  const synced = run(cwd, 'sync')
  expect(synced.code).toBe(0)
  expect(synced.stderr).not.toContain('Disabled section')

  const doctor = run(cwd, 'doctor', '--json')
  expect(doctor.code).toBe(0)

  const rows = JSON.parse(doctor.stdout) as {
    file: string
    level: string
    message: string
  }[]

  expect(
    rows
      .filter(({ message }) => message.startsWith('Disabled sections'))
      .map(({ file, level }) => [file, level]),
  ).toEqual([
    ['atlas.json', 'ok'],
    ['apps/web', 'ok'],
  ])

  expect(
    rows
      .filter(({ file }) => file.endsWith('AGENTS.md'))
      .map(({ file, level, message }) => [file, level, message]),
  ).toEqual([
    [
      'apps/web/AGENTS.md',
      'ok',
      'Generated guidance matches the rules and pins.',
    ],
    ['AGENTS.md', 'ok', 'Generated guidance matches the rules and pins.'],
  ])
})

test('names the personal profile manifest under --home in the fix', () => {
  const home = fixture()

  put(
    home,
    '.atlas/atlas.json',
    JSON.stringify({
      schema: 2,
      hosts: ['codex'],
      packs: { core: '1.2.0' },
      disabled: { core: ['Gone'] },
    }),
  )

  const scope = ['--scope', 'user', '--home', home]
  const synced = run(home, 'sync', ...scope)
  const fix = `Remove the entry from disabled["core"] in ${home.replaceAll('\\', '/')}/.atlas/atlas.json.`

  expect(synced.code).toBe(0)

  expect(synced.stderr).toContain(
    `Disabled section "Gone" is not in core@1.2.0. ${fix}`,
  )

  expect(run(home, 'doctor', ...scope).stdout).toContain(`→ ${fix}`)
})

test('escapes control and line separator characters in warnings', () => {
  const cwd = project(
    { core: ['Bad\u0085\u2028\u2029\u007f\u001b[31m'] },
    undefined,
  )

  const { stderr } = run(cwd, 'sync')

  expect(stderr).toContain(
    'Disabled section "Bad\\u0085\\u2028\\u2029\\u007f\\u001b[31m" is not in core@1.2.0.',
  )
})
