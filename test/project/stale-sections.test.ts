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
      'team/review': ['Examples', { heading: 'Examples', occurrence: 3 }],
    },
    { react: ['Removed heading'] },
  )

test('sync warns on stderr about entries the pinned version cannot resolve', () => {
  const cwd = stale()
  const synced = run(cwd, 'sync')

  expect(synced.code).toBe(0)
  expect(synced.stdout).not.toContain('Disabled section')

  expect(synced.stderr).toContain(
    'Disabled section "Spacing within funcs" is not in core@1.2.0. New in 1.2.0: "Spacing within functions". Run atlas doctor to see how to remove the entry.',
  )

  expect(synced.stderr).toContain(
    'Disabled section "Examples" matches more than one section in team/review@1.0.0, so Atlas renders them. Run atlas doctor to see how to remove the entry.',
  )

  expect(synced.stderr).toContain(
    'apps/web: Disabled section "Removed heading" is not in react@1.0.0. Run atlas doctor to see how to remove the entry.',
  )

  expect(synced.stderr).toContain(
    'Disabled section "Examples" (3) is not in team/review@1.0.0. Run atlas doctor',
  )

  expect(synced.stderr).not.toContain('"Tests"')
})

test('doctor warns per stale entry and names the command that removes it', () => {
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

  const remove = (command: string) => `Run ${command} to remove the entry.`

  const expected = [
    {
      file: 'atlas.json',
      problem:
        'Disabled section "Spacing within funcs" is not in core@1.2.0. New in 1.2.0: "Spacing within functions".',
      action: remove("atlas rules enable core 'Spacing within funcs'"),
    },
    {
      file: 'atlas.json',
      problem:
        'Disabled section "Examples" matches more than one section in team/review@1.0.0, so Atlas renders them.',
      action: remove('atlas rules enable team/review Examples'),
    },
    {
      file: 'atlas.json',
      problem: 'Disabled section "Examples" (3) is not in team/review@1.0.0.',
      action: remove('atlas rules enable team/review Examples'),
    },
    {
      file: 'apps/web',
      problem: 'Disabled section "Removed heading" is not in react@1.0.0.',
      action: remove(
        "atlas rules enable react 'Removed heading' --path apps/web",
      ),
    },
  ]

  expect(rows).toEqual(
    expected.map(({ file, problem, action }) => ({
      ok: true,
      file,
      level: 'warn',
      message: `${problem} ${action}`,
      action,
    })),
  )

  expect(run(cwd, 'doctor').stdout).toContain(
    "→ Run atlas rules enable core 'Spacing within funcs' to remove the entry.",
  )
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

  const rows = (
    JSON.parse(run(cwd, 'doctor', '--json').stdout) as {
      file: string
      level: string
      message: string
    }[]
  ).filter(({ message }) => message.startsWith('Disabled sections'))

  expect(rows.map(({ file, level }) => [file, level])).toEqual([
    ['atlas.json', 'ok'],
    ['apps/web', 'ok'],
  ])
})

test('doctor names the personal profile flags in the fix command', () => {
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

  expect(synced.code).toBe(0)

  expect(synced.stderr).toContain(
    `Disabled section "Gone" is not in core@1.2.0. Run atlas doctor --scope user --home ${home} to see how to remove the entry.`,
  )

  expect(run(home, 'doctor', ...scope).stdout).toContain(
    `Run atlas rules enable core Gone --scope user --home ${home} to remove the entry.`,
  )
})
