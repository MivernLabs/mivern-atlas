import { join } from 'node:path'
import { rmSync, existsSync, writeFileSync } from 'node:fs'
import { afterEach, test, expect } from 'bun:test'
import { homesSupport, schemaSupport, shownPath } from '../support/index.ts'

const { removeFixtures } = homesSupport

const { layout, main, runner, read, habitsPin, put, layout5, main5 } =
  schemaSupport

afterEach(removeFixtures)

const markerOf = (real: string, name: string) =>
  join(real, `.agents/skills/${name}/.atlas-skill.json`)

test('a 0.1.0 source that guidance and skills read from different folders upgrades to a split source', () => {
  const { base, real, link, written, resolved, state } = layout({
    manifest: main.guidance,
    skills: true,
  })

  const run = runner(base)
  const scope = ['--scope', 'user', '--home', link]
  // Sync reads schema 1 as main did and records the lock, installs and markers.
  expect(run('sync', ...scope).code).toBe(0)
  const lock = read(join(state, 'atlas.lock.json'))
  expect(lock).toContain('"source": "path:../x/catalog"')

  const unchanged = [
    join(state, 'atlas.skills.json'),
    join(state, 'atlas.skills.lock.json'),
    markerOf(real, 'notes-check'),
  ]

  const before = unchanged.map(read)
  const update = run('update', ...scope)
  expect(update.stderr).toBe('')
  expect(update.code).toBe(0)

  expect(read(join(state, 'atlas.json'))).toBe(`{
  "schema": 2,
  "sources": {
    "personal": {
      "guidance": "../../links/deeper/x/catalog",
      "skills": "../x/catalog"
    }
  },
  "packs": ${habitsPin}
}
`)

  expect(read(join(state, 'atlas.lock.json'))).toBe(
    lock.replace(
      '"source": "path:../x/catalog"',
      '"source": "path:../../links/deeper/x/catalog"',
    ),
  )

  expect(unchanged.map(read)).toEqual(before)
  rmSync(join(state, 'skill-cache'), { recursive: true, force: true })
  const synced = run('sync', ...scope)
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)
  expect(read(join(real, '.codex/AGENTS.md'))).toContain('# Written habits')
  const doctor = run('doctor', ...scope, '--json')
  expect(doctor.code).toBe(0)

  expect(JSON.parse(doctor.stdout)).toContainEqual(
    expect.objectContaining({
      level: 'info',
      message: `Source personal reads guidance packs from ${shownPath(written)} and skills from ${shownPath(resolved)}.`,
    }),
  )

  // A new guidance pack and a new skill each come from their own folder.
  put(join(written, 'extra/1.0.0.md'), '# Written extra\n')
  expect(run('add', 'personal/extra', ...scope).code).toBe(0)
  expect(read(join(real, '.codex/AGENTS.md'))).toContain('# Written extra')

  put(
    join(resolved, 'more/1.0.0.json'),
    '{"schema":1,"name":"more","version":"1.0.0","resources":[{"kind":"skill","path":"skills/more-check"}]}',
  )

  put(
    join(resolved, 'more/skills/more-check/SKILL.md'),
    '---\nname: more-check\ndescription: More fixture.\n---\n\nBody.\n',
  )

  const added = run(
    'skill',
    'add',
    'personal/more@1.0.0',
    '--host',
    'codex',
    ...scope,
  )

  expect(added.stderr).toBe('')

  expect(read(join(real, '.agents/skills/more-check/SKILL.md'))).toContain(
    'More fixture.',
  )

  expect(
    JSON.parse(read(join(state, 'atlas.skills.lock.json'))).skills['more-check']
      .source,
  ).toBe('catalog:../x/catalog:more/skills/more-check')
})

test('two 0.1.0 sources with split readings both upgrade', () => {
  const { base, real, state, scope } = layout5(
    main5.twoManifest,
    main5.twoSkills,
    main5.twoLock,
  )

  const run = runner(base)
  expect(run('update', ...scope).code).toBe(0)

  expect(JSON.parse(read(join(state, 'atlas.json'))).sources).toEqual({
    personal: {
      guidance: '../../links/deeper/x/catalog',
      skills: '../x/catalog',
    },
    team: { guidance: '../../links/deeper/y/catalog', skills: '../y/catalog' },
  })

  expect(read(join(state, 'atlas.skills.json'))).toBe(main5.twoSkills)
  expect(read(join(state, 'atlas.skills.lock.json'))).toBe(main5.twoLock)
  rmSync(join(state, 'skill-cache'), { recursive: true, force: true })
  expect(run('sync', ...scope).code).toBe(0)
  const agents = read(join(real, '.codex/AGENTS.md'))
  expect(agents).toContain('# Written habits')
  expect(agents).toContain('# Written rules')

  expect(existsSync(join(real, '.agents/skills/notes-check/SKILL.md'))).toBe(
    true,
  )

  expect(existsSync(join(real, '.agents/skills/tools-check/SKILL.md'))).toBe(
    true,
  )

  expect(run('doctor', ...scope).code).toBe(0)
})

test('sync that stores absolute paths in a 0.1.0 profile also writes the split source', () => {
  const { base, link, state, resolved } = layout({
    manifest: '{}',
    skills: true,
  })

  writeFileSync(
    join(state, 'atlas.json'),
    JSON.stringify({
      ...JSON.parse(main.guidance),
      sources: { personal: '../x/catalog', mirror: resolved },
    }),
  )

  const synced = runner(base)('sync', '--scope', 'user', '--home', link)
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)
  const manifest = JSON.parse(read(join(state, 'atlas.json')))
  expect(manifest.schema).toBe(2)

  expect(manifest.sources).toEqual({
    personal: {
      guidance: '../../links/deeper/x/catalog',
      skills: '../x/catalog',
    },
    mirror: '../x/catalog',
  })
})
