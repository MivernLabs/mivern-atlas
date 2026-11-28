import { join } from 'node:path'
import {
  mkdirSync,
  symlinkSync,
  writeFileSync,
  rmSync,
  existsSync,
} from 'node:fs'
import { afterEach, test, expect } from 'bun:test'
import { homesSupport, schemaSupport } from '../support/index.ts'

const { removeFixtures, directory } = homesSupport
const { put, runner, read, layout, main } = schemaSupport

afterEach(removeFixtures)

test('two catalogs whose skill folders are the same place are one skill source', () => {
  const project = directory('atlas-project-')

  put(
    join(project, 'catalog-a/notes/1.0.0.json'),
    '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"}]}',
  )

  put(
    join(project, 'catalog-a/notes/skills/notes-check/SKILL.md'),
    '---\nname: notes-check\ndescription: Notes.\n---\n\nBody.\n',
  )

  mkdirSync(join(project, 'catalog-b'))
  symlinkSync('../catalog-a/notes', join(project, 'catalog-b/notes'), 'dir')
  const run = runner(project)
  expect(run('init').code).toBe(0)
  const manifest = JSON.parse(read(join(project, 'atlas.json')))

  writeFileSync(
    join(project, 'atlas.json'),
    JSON.stringify({
      ...manifest,
      sources: { a: 'catalog-a', b: 'catalog-b' },
    }),
  )

  expect(run('skill', 'add', 'a/notes@1.0.0', '--host', 'codex').code).toBe(0)
  const again = run('skill', 'add', 'b/notes@1.0.0', '--host', 'codex')
  expect(again.stderr).toBe('')
  expect(again.stdout).toContain('current:')
})

test('a directory skill re-added as a catalog request records the catalog request', () => {
  const base = directory('atlas-kinds-')
  const project = join(base, 'project')

  put(
    join(base, 'cat/notes/1.0.0.json'),
    '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"}]}',
  )

  put(
    join(base, 'cat/notes/skills/notes-check/SKILL.md'),
    '---\nname: notes-check\ndescription: Notes.\n---\n\nBody.\n',
  )

  mkdirSync(project)
  const run = runner(project)
  expect(run('init').code).toBe(0)

  writeFileSync(
    join(project, 'atlas.json'),
    JSON.stringify({
      ...JSON.parse(read(join(project, 'atlas.json'))),
      sources: { team: '../cat' },
    }),
  )

  expect(
    run('skill', 'add', '../cat/notes/skills/notes-check', '--host', 'codex')
      .code,
  ).toBe(0)

  const added = run('skill', 'add', 'team/notes@1.0.0', '--host', 'codex')
  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)

  expect(
    JSON.parse(read(join(project, 'atlas.skills.json'))).skills['notes-check']
      .request,
  ).toBe('team/notes@1.0.0')

  expect(
    JSON.parse(read(join(project, 'atlas.skills.lock.json'))).skills[
      'notes-check'
    ],
  ).toEqual(
    expect.objectContaining({
      source: 'catalog:../cat:notes/skills/notes-check',
      revision: '1.0.0',
    }),
  )

  rmSync(join(project, '.atlas/skill-cache'), { recursive: true, force: true })
  const synced = run('sync')
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)
})

test('skill add of a bundled pack ignores a source alias with the same name', () => {
  const { base, real, link, state } = layout({
    manifest: JSON.stringify({
      ...JSON.parse(main.guidance),
      sources: { react: '../x/catalog' },
      packs: {
        'react/habits': JSON.parse(main.guidance).packs['personal/habits'],
      },
    }),
  })

  const added = runner(base)(
    'skill',
    'add',
    'react@1.0.0',
    '--host',
    'codex',
    '--scope',
    'user',
    '--home',
    link,
  )

  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)

  expect(
    existsSync(join(real, '.agents/skills/remote-data-ownership/SKILL.md')),
  ).toBe(true)

  expect(JSON.parse(read(join(state, 'atlas.json'))).schema).toBe(1)
})

test('a pack version that moves a skill folder updates the installed skill', () => {
  const project = directory('atlas-moved-skill-')

  const skill = (body: string) =>
    `---\nname: notes-check\ndescription: Notes.\n---\n\n${body}\n`

  const descriptor = (catalog: string, version: string, path: string) =>
    put(
      join(project, catalog, `notes/${version}.json`),
      JSON.stringify({
        schema: 1,
        name: 'notes',
        version,
        resources: [{ kind: 'skill', path }],
      }),
    )

  descriptor('catalog', '1.0.0', 'skills/notes-check')
  descriptor('catalog', '1.1.0', 'moved/notes-check')
  descriptor('other', '1.2.0', 'skills/notes-check')
  put(join(project, 'catalog/notes/skills/notes-check/SKILL.md'), skill('One.'))
  put(join(project, 'catalog/notes/moved/notes-check/SKILL.md'), skill('Two.'))
  put(join(project, 'other/notes/skills/notes-check/SKILL.md'), skill('Other.'))
  const run = runner(project)
  expect(run('init').code).toBe(0)
  expect(run('source', 'add', 'team', './catalog').code).toBe(0)
  expect(run('source', 'add', 'other', './other').code).toBe(0)

  expect(run('skill', 'add', 'team/notes@1.0.0', '--host', 'codex').code).toBe(
    0,
  )

  const moved = run('skill', 'add', 'team/notes@1.1.0', '--host', 'codex')
  expect(moved.stderr).toBe('')
  expect(moved.stdout).toContain('update:')
  const installed = join(project, '.agents/skills/notes-check/SKILL.md')
  expect(read(installed)).toBe(skill('Two.'))

  expect(JSON.parse(read(join(project, 'atlas.skills.lock.json')))).toEqual({
    schema: 1,
    skills: {
      'notes-check': expect.objectContaining({
        source: 'catalog:./catalog:notes/moved/notes-check',
        revision: '1.1.0',
      }),
    },
  })

  expect(run('sync').code).toBe(0)
  expect(run('doctor').code).toBe(0)
  const other = run('skill', 'add', 'other/notes@1.2.0', '--host', 'codex')
  expect(other.code).toBe(1)
  expect(other.stderr).toContain('already declared from a different source')
  expect(read(installed)).toBe(skill('Two.'))
})

test('a different skill folder at the same pack version stays a different source', () => {
  const project = directory('atlas-same-version-')
  const skill = '---\nname: notes-check\ndescription: Notes.\n---\n\nSame.\n'

  put(
    join(project, 'catalog/notes/1.0.0.json'),
    JSON.stringify({
      schema: 1,
      name: 'notes',
      version: '1.0.0',
      resources: ['one', 'two'].map((folder) => ({
        kind: 'skill',
        path: `skills/${folder}`,
      })),
    }),
  )

  // Both folders hold identical bytes with the same frontmatter name.
  for (const folder of ['one', 'two'])
    put(join(project, `catalog/notes/skills/${folder}/SKILL.md`), skill)

  const run = runner(project)
  expect(run('init').code).toBe(0)
  expect(run('source', 'add', 'team', './catalog').code).toBe(0)
  const add = ['skill', 'add', 'team/notes@1.0.0', '--host', 'codex']
  expect(run(...add, '--name', 'one').code).toBe(0)
  const lock = read(join(project, 'atlas.skills.lock.json'))
  const other = run(...add, '--name', 'two')
  expect(other.code).toBe(1)
  expect(other.stderr).toContain('already declared from a different source')
  expect(read(join(project, 'atlas.skills.lock.json'))).toBe(lock)
  expect(run('sync').code).toBe(0)
  expect(run('doctor').code).toBe(0)
})
