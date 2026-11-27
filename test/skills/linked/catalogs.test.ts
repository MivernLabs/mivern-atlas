import { join } from 'node:path'
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { afterEach, test, expect } from 'bun:test'
import { homesSupport, linkedHomeSupport } from '../../support/index.ts'

const { removeFixtures, directory } = homesSupport
const { catalogPack, runner, json } = linkedHomeSupport

afterEach(removeFixtures)

test('a renamed catalog source records the new request', () => {
  const project = directory('atlas-project-')
  const catalog = join(project, 'catalog')
  for (const version of ['1.0.0', '2.0.0'])
    catalogPack(catalog, 'notes', version, [
      { kind: 'skill', path: 'skills/notes-check' },
    ])
  mkdirSync(join(catalog, 'notes/skills/notes-check'), { recursive: true })

  const notes = (version: string) =>
    writeFileSync(
      join(catalog, 'notes/skills/notes-check/SKILL.md'),
      `---\nname: notes-check\ndescription: Version ${version}.\n---\n\nBody.\n`,
    )

  notes('1.0.0')
  const run = runner(project)
  expect(run('init').code).toBe(0)
  const manifest = json(join(project, 'atlas.json'))

  writeFileSync(
    join(project, 'atlas.json'),
    JSON.stringify({ ...manifest, sources: { first: 'catalog' } }),
  )

  expect(run('skill', 'add', 'first/notes@1.0.0', '--host', 'codex').code).toBe(
    0,
  )

  writeFileSync(
    join(project, 'atlas.json'),
    JSON.stringify({ ...manifest, sources: { second: './catalog' } }),
  )

  notes('2.0.0')
  const updated = run('skill', 'add', 'second/notes@2.0.0', '--host', 'codex')
  expect(updated.stderr).toBe('')
  expect(updated.stdout).toContain('update:')

  expect(
    json(join(project, 'atlas.skills.json')).skills['notes-check'].request,
  ).toBe('second/notes@2.0.0')

  rmSync(join(project, '.atlas/skill-cache'), { recursive: true })
  const synced = run('sync')
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)
})

test('an equivalent skill source keeps its recorded name and takes the new pack version', () => {
  const project = directory('atlas-project-')
  const catalog = join(project, 'catalog')

  const notes = (version: string) =>
    writeFileSync(
      join(catalog, 'notes/skills/notes-check/SKILL.md'),
      `---\nname: notes-check\ndescription: Version ${version}.\n---\n\nBody.\n`,
    )

  for (const version of ['1.0.0', '2.0.0'])
    catalogPack(catalog, 'notes', version, [
      { kind: 'skill', path: 'skills/notes-check' },
    ])
  mkdirSync(join(catalog, 'notes/skills/notes-check'), { recursive: true })
  notes('1.0.0')
  const run = runner(project)
  expect(run('init').code).toBe(0)
  const manifest = json(join(project, 'atlas.json'))

  writeFileSync(
    join(project, 'atlas.json'),
    JSON.stringify({
      ...manifest,
      sources: { first: 'catalog', second: './catalog' },
    }),
  )

  expect(run('skill', 'add', 'first/notes@1.0.0', '--host', 'codex').code).toBe(
    0,
  )

  notes('2.0.0')
  const updated = run('skill', 'add', 'second/notes@2.0.0', '--host', 'codex')
  expect(updated.stderr).toBe('')
  expect(updated.stdout).toContain('update:')

  expect(
    json(join(project, 'atlas.skills.json')).skills['notes-check'].request,
  ).toBe('first/notes@2.0.0')

  rmSync(join(project, '.atlas/skill-cache'), { recursive: true })
  const synced = run('sync')
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)

  expect(
    readFileSync(join(project, '.agents/skills/notes-check/SKILL.md'), 'utf8'),
  ).toContain('Version 2.0.0')
})
