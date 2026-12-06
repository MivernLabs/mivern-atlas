import { join } from 'node:path'
import { readFileSync, rmSync, mkdirSync, symlinkSync } from 'node:fs'
import { afterEach, test, expect } from 'bun:test'
import { parseManifest } from '../../src/manifest/index.ts'
import {
  homesSupport,
  schemaSupport,
  withoutAccess,
  deniedError,
  shownPath,
} from '../support/index.ts'

const { removeFixtures, directory } = homesSupport
const { layout, main, put, runner, root, habitsPin } = schemaSupport

afterEach(removeFixtures)

test('an unknown manifest schema names the supported versions', () => {
  expect(() => parseManifest('{"schema":4,"packs":{}}', 'atlas.json')).toThrow(
    'atlas.json must have schema 1, 2 or 3 and a packs object.',
  )
})

test.each([
  ['only other versions', '2.0.0', '# Resolved habits two\n'],
  ['an identical copy', '1.0.0', '# Written habits\n'],
  ['different content at the same version', '1.0.0', '# Resolved habits\n'],
])(
  'a schema 1 guidance source reads as main did when the resolved reading holds %s',
  (_, version, text) => {
    const { base, real, link, resolved, manifest } = layout({
      manifest: main.guidance,
    })

    put(join(resolved, `habits/${version}.md`), text)
    const run = runner(base)
    const scope = ['--scope', 'user', '--home', link]
    const synced = run('sync', ...scope)
    expect(synced.stderr).toBe('')
    expect(synced.code).toBe(0)

    expect(readFileSync(join(real, '.codex/AGENTS.md'), 'utf8')).toContain(
      '# Written habits',
    )

    expect(readFileSync(manifest, 'utf8')).toBe(main.guidance)
    const doctor = run('doctor', ...scope)
    expect(doctor.code).toBe(0)
    expect(readFileSync(manifest, 'utf8')).toBe(main.guidance)
    const update = run('update', ...scope)
    expect(update.stderr).toBe('')

    expect(update.stdout).toContain(
      'Selected packs are current in the configured sources.',
    )

    expect(
      JSON.parse(readFileSync(manifest, 'utf8')).packs['personal/habits']
        .version,
    ).toBe('1.0.0')

    expect(readFileSync(join(real, '.codex/AGENTS.md'), 'utf8')).toContain(
      '# Written habits',
    )

    expect(run('doctor', ...scope).code).toBe(0)
  },
)

test('a schema 2 route that leaves the home after normalizing reads from the resolved home', () => {
  const { base, real, link, resolved } = layout({
    manifest: '{"schema":2,"sources":{"personal":"./../x/catalog"},"packs":{}}',
  })

  put(join(resolved, 'habits/1.0.0.md'), '# Resolved habits\n')

  const added = runner(base)(
    'add',
    'personal/habits',
    '--scope',
    'user',
    '--home',
    link,
  )

  expect(added.stderr).toBe('')
  const guidance = readFileSync(join(real, '.codex/AGENTS.md'), 'utf8')
  expect(guidance).toContain('# Resolved habits')
  expect(guidance).not.toContain('# Written habits')
})

test.skipIf(root)(
  'a permission error affects only the folder Atlas reads',
  () => {
    const { base, real, link } = layout({ manifest: main.guidance })
    const run = runner(base)
    const scope = ['--scope', 'user', '--home', link]

    // Schema 1 reads guidance from the written home, so the resolved reading is never probed.
    withoutAccess(join(base, 'real/x'), () => {
      const synced = run('sync', ...scope)
      expect(synced.stderr).toBe('')

      expect(readFileSync(join(real, '.codex/AGENTS.md'), 'utf8')).toContain(
        '# Written habits',
      )
    })

    withoutAccess(join(base, 'links/deeper/x'), () => {
      const refused = run('sync', ...scope)
      expect(refused.code).toBe(1)
      expect(refused.stderr).toContain('Atlas cannot read ')
      expect(refused.stderr).toContain(shownPath(join(base, 'links/deeper/x')))

      expect(refused.stderr).toContain(
        'Give your account read and search access to it, then rerun the command.',
      )

      expect(refused.stderr).not.toContain(deniedError.code)
    })
  },
)

const upgraded = (route: string, packs: string) => `{
  "schema": 2,
  "sources": {
    "personal": "${route}"
  },
  "packs": ${packs}
}
`

test.each([
  [
    'no pin or skill',
    main.neither,
    false,
    upgraded('../../links/deeper/x/catalog', '{}'),
  ],
  [
    'only guidance pins',
    main.guidance,
    false,
    upgraded('../../links/deeper/x/catalog', habitsPin),
  ],
  ['only skills', main.neither, true, upgraded('../x/catalog', '{}')],
] as const)(
  'writing a schema 1 manifest whose source has %s upgrades it to schema 2',
  (_, manifestText, skills, expected) => {
    const { base, real, link, state, manifest } = layout({
      manifest: manifestText,
      skills,
    })

    const run = runner(base)
    const scope = ['--scope', 'user', '--home', link]
    const update = run('update', ...scope)
    expect(update.stderr).toBe('')
    expect(update.code).toBe(0)
    expect(readFileSync(manifest, 'utf8')).toBe(expected)
    rmSync(join(state, 'skill-cache'), { recursive: true, force: true })
    const synced = run('sync', ...scope)
    expect(synced.stderr).toBe('')
    expect(synced.code).toBe(0)

    if (manifestText === main.guidance)
      expect(readFileSync(join(real, '.codex/AGENTS.md'), 'utf8')).toContain(
        '# Written habits',
      )
    if (skills)
      expect(
        readFileSync(join(real, '.agents/skills/notes-check/SKILL.md'), 'utf8'),
      ).toContain('Notes fixture.')

    expect(run('doctor', ...scope).code).toBe(0)
  },
)

test('writing a schema 1 manifest whose source names one place in both readings keeps the route', () => {
  const base = directory('atlas-schema-parent-')
  mkdirSync(join(base, 'real/h/.codex'), { recursive: true })
  symlinkSync(join(base, 'real'), join(base, 'links'), 'dir')
  put(join(base, 'real/x/catalog/habits/1.0.0.md'), '# Written habits\n')
  const manifest = join(base, 'real/h/.atlas/atlas.json')
  put(manifest, main.parent)

  const update = runner(base)(
    'update',
    '--scope',
    'user',
    '--home',
    join(base, 'links/h'),
  )

  expect(update.stderr).toBe('')

  expect(readFileSync(manifest, 'utf8')).toBe(
    upgraded('../../real/x/catalog', habitsPin),
  )
})
