import {
  rmSync,
  existsSync,
  symlinkSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
} from 'node:fs'
import { join, relative, sep } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { shellWord } from '../../src/files/index.ts'
import { homesSupport, schemaSupport } from '../support/index.ts'

const { removeFixtures, directory } = homesSupport
const { hash, runner, layout5, main5, put, read, layout } = schemaSupport

afterEach(removeFixtures)

const alias = (route: string) => `local-${hash(route).slice(0, 12)}`

function syncedAfterConversion(
  real: string,
  state: string,
  run: ReturnType<typeof runner>,
  scope: string[],
) {
  rmSync(join(state, 'skill-cache'), { recursive: true, force: true })
  const synced = run('sync', ...scope)
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)
  expect(run('doctor', ...scope).code).toBe(0)
  expect(existsSync(join(real, '.claude'))).toBe(false)

  return synced
}

test('after an upgrade a direct source keeps its name, and add and remove work with it', () => {
  const { base, real, link, state, scope } = layout5(main5.direct)

  put(
    join(base, 'links/deeper/x/direct/plans/2.0.0.json'),
    '{"schema":1,"name":"plans","version":"2.0.0","resources":[{"kind":"instructions","path":"two.md"}]}',
  )

  put(join(base, 'links/deeper/x/direct/plans/two.md'), '# Plans two\n')
  const run = runner(join(base, 'links/deeper/x'))
  expect(run('update', ...scope).code).toBe(0)

  expect(JSON.parse(read(join(state, 'atlas.json'))).sources).toEqual({
    'local-518e08c8dd1a': '../../links/deeper/x/direct',
  })

  // The name shown in atlas.json selects the next version and removes the pack.
  const bumped = run('add', 'local-518e08c8dd1a/plans@2.0.0', ...scope)
  expect(bumped.stderr).toBe('')

  expect(
    JSON.parse(read(join(state, 'atlas.json'))).packs[
      'local-518e08c8dd1a/plans'
    ].version,
  ).toBe('2.0.0')

  expect(read(join(real, '.codex/AGENTS.md'))).toContain('# Plans two')
  // The accepted cost: a direct add of the folder now stores a new route string,
  // so it registers its own generated source next to the old one, and says so.
  const twin = alias('../../links/deeper/x/direct')
  const added = run('add', './direct/plans/2.0.0.json', ...scope)
  expect(added.stderr).toBe('')

  expect(added.stdout).toContain(
    `Pack plans is now selected from both local-518e08c8dd1a and ${twin}, which name the same folder. ` +
      `Run atlas remove local-518e08c8dd1a/plans --scope user --home ${shellWord(link.split(sep).join('/'))} to keep only the new source.`,
  )

  expect(
    Object.keys(JSON.parse(read(join(state, 'atlas.json'))).sources),
  ).toEqual(['local-518e08c8dd1a', twin])

  // Adding it again reuses the new source and still warns while the old one selects the pack.
  expect(run('add', './direct/plans/2.0.0.json', ...scope).stdout).toContain(
    `Pack plans is now selected from both local-518e08c8dd1a and ${twin}`,
  )

  const doctor = run('doctor', ...scope, '--json')

  expect(JSON.parse(doctor.stdout)).toContainEqual(
    expect.objectContaining({
      level: 'warn',
      message: expect.stringContaining(
        'Pack plans is selected from both local-518e08c8dd1a and',
      ),
    }),
  )

  const removed = run('remove', 'local-518e08c8dd1a/plans', ...scope)
  expect(removed.stderr).toBe('')

  expect(
    Object.keys(JSON.parse(read(join(state, 'atlas.json'))).packs),
  ).toEqual([`${twin}/plans`])
})

test("a direct descriptor's next version through a linked temp folder replaces its pin in a project", () => {
  const project = directory('atlas-project-')
  // Spell the catalog through a link to a temp folder, as /tmp is on macOS.
  const real = directory('atlas-direct-')
  const spelled = join(directory('atlas-direct-link-'), 'tmp')
  symlinkSync(real, spelled, 'dir')

  {
    for (const [version, text] of [
      ['1.0.0', '# Notes one\n'],
      ['2.0.0', '# Notes two\n'],
    ] as const) {
      put(
        join(spelled, `notes/${version}.json`),
        JSON.stringify({
          schema: 1,
          name: 'notes',
          version,
          resources: [{ kind: 'instructions', path: `${version}.md` }],
        }),
      )

      put(join(spelled, `notes/${version}.md`), text)
    }

    const run = runner(project)
    expect(run('init').code).toBe(0)
    expect(run('add', join(spelled, 'notes/1.0.0.json')).code).toBe(0)
    const bumped = run('add', join(spelled, 'notes/2.0.0.json'))
    expect(bumped.stderr).toBe('')
    const manifest = JSON.parse(read(join(project, 'atlas.json')))
    expect(Object.keys(manifest.sources)).toHaveLength(1)

    expect(Object.values(manifest.sources)).toEqual([
      relative(project, spelled).split('\\').join('/'),
    ])

    const agents = read(join(project, 'AGENTS.md'))
    expect(agents).toContain('# Notes two')
    expect(agents).not.toContain('# Notes one')
  }
})

test.each(['shared by guidance and skills', 'used only by skills'])(
  'an absolute schema 1 source %s has one reading',
  (use) => {
    const { base, real, link, state } = layout({ manifest: '{}' })
    const catalog = join(base, 'real/x/catalog')
    put(join(catalog, 'habits/1.0.0.md'), '# Shared habits\n')
    const pin = hash('# Shared habits')

    writeFileSync(
      join(state, 'atlas.json'),
      JSON.stringify({
        schema: 1,
        sources: { team: catalog },
        packs: use.startsWith('shared')
          ? { 'team/habits': { version: '1.0.0', sha256: pin } }
          : {},
      }),
    )

    const run = runner(base)
    const scope = ['--scope', 'user', '--home', link]

    expect(
      run('skill', 'add', 'team/notes@1.0.0', ...scope, '--host', 'codex').code,
    ).toBe(0)

    const update = run('update', ...scope)
    expect(update.stderr).toBe('')

    expect(JSON.parse(read(join(state, 'atlas.json'))).sources).toEqual({
      team: '../x/catalog',
    })

    syncedAfterConversion(real, state, run, scope)

    if (use.startsWith('shared'))
      expect(read(join(real, '.codex/AGENTS.md'))).toContain('# Shared habits')

    expect(read(join(real, '.agents/skills/notes-check/SKILL.md'))).toContain(
      'Notes fixture.',
    )
  },
)

test.each(['project', 'user'])(
  'a %s source through a link outside the home keeps the link in its route',
  (scopeName) => {
    const base = directory('atlas-current-')
    put(join(base, 'v1/habits/1.0.0.md'), '# Habits v1\n')
    put(join(base, 'v2/habits/1.0.0.md'), '# Habits v1\n')
    put(join(base, 'v2/habits/2.0.0.md'), '# Habits v2\n')
    symlinkSync('v1', join(base, 'current'), 'dir')
    const work = join(base, 'work')
    mkdirSync(work)
    const home = join(base, 'home')
    mkdirSync(join(home, '.codex'), { recursive: true })

    const scope =
      scopeName === 'user' ? ['--scope', 'user', '--home', home] : []

    const run = runner(work)
    expect(run('init', ...scope).code).toBe(0)
    expect(run('source', 'add', 'team', '../current', ...scope).code).toBe(0)

    const manifestPath =
      scopeName === 'user'
        ? join(home, '.atlas/atlas.json')
        : join(work, 'atlas.json')

    // main stored the route as typed in a project and relative to the home as written in a profile.
    const expected =
      scopeName === 'user'
        ? relative(home, join(base, 'current')).split(sep).join('/')
        : '../current'

    expect(JSON.parse(read(manifestPath)).sources.team).toBe(expected)
    expect(run('add', 'team/habits', ...scope).code).toBe(0)

    const guidance =
      scopeName === 'user'
        ? join(home, '.codex/AGENTS.md')
        : join(work, 'AGENTS.md')

    expect(read(guidance)).toContain('# Habits v1')
    rmSync(join(base, 'current'))
    symlinkSync('v2', join(base, 'current'), 'dir')
    const update = run('update', ...scope)
    expect(update.stderr).toBe('')
    expect(read(guidance)).toContain('# Habits v2')
  },
)

test.skipIf(!existsSync('/private/tmp'))(
  'a direct descriptor through /tmp and then /private/tmp is two sources, as main does',
  () => {
    const project = directory('atlas-project-')
    const spelled = mkdtempSync('/tmp/atlas-direct-')

    try {
      for (const [version, text] of [
        ['1.0.0', '# Notes one\n'],
        ['2.0.0', '# Notes two\n'],
      ] as const) {
        put(
          join(spelled, `notes/${version}.json`),
          JSON.stringify({
            schema: 1,
            name: 'notes',
            version,
            resources: [{ kind: 'instructions', path: `${version}.md` }],
          }),
        )

        put(join(spelled, `notes/${version}.md`), text)
      }

      const run = runner(project)
      expect(run('init').code).toBe(0)
      expect(run('add', join(spelled, 'notes/1.0.0.json')).code).toBe(0)

      expect(
        run('add', join('/private', spelled, 'notes/2.0.0.json')).code,
      ).toBe(0)

      // main related each spelling to the project as written, so the two strings differ.
      const routes = [
        relative(project, spelled),
        relative(project, join('/private', spelled)),
      ].map((route) => route.split('\\').join('/'))

      const manifest = JSON.parse(read(join(project, 'atlas.json')))
      expect(Object.values(manifest.sources).sort()).toEqual([...routes].sort())

      expect(Object.keys(manifest.packs)).toEqual(
        expect.arrayContaining(routes.map((route) => `${alias(route)}/notes`)),
      )
    } finally {
      rmSync(spelled, { recursive: true, force: true })
    }
  },
)
