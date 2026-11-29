import { join } from 'node:path'
import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  realpathSync,
  symlinkSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { afterEach, test, expect } from 'bun:test'
import { homesSupport, linkedHomeSupport } from '../support/index.ts'

const { removeFixtures, directory } = homesSupport
const { linkedHome, profile, runner, json, catalogPack } = linkedHomeSupport

afterEach(removeFixtures)

test('a source added from the real home path is stored relative to the linked home', () => {
  const { real, link } = linkedHome()
  const work = join(real, 'work')
  const pack = join(work, 'personal/packs/habits')
  mkdirSync(pack, { recursive: true })
  writeFileSync(join(pack, '1.0.0.md'), '# Personal habits\n')
  profile(link, ['codex'])
  const run = runner(work)
  const scope = ['--scope', 'user', '--home', link]
  const added = run('source', 'add', 'personal', './personal/packs', ...scope)
  expect(added.stderr).toContain('resolves outside ~/.atlas')
  expect(added.code).toBe(0)

  expect(json(join(real, '.atlas/atlas.json')).sources).toEqual({
    personal: 'work/personal/packs',
  })

  expect(run('add', 'personal/habits', ...scope).code).toBe(0)

  expect(
    readFileSync(join(realpathSync(link), '.codex/AGENTS.md'), 'utf8'),
  ).toContain('# Personal habits\n')

  const doctor = run('doctor', ...scope)
  expect(doctor.stderr).toBe('')
  expect(doctor.code).toBe(0)
})

test('re-adding a pack descriptor keeps one source per spelling, as main does', () => {
  const { link } = linkedHome()
  const cwd = directory('atlas-cwd-')
  const pack = join(cwd, 'catalog/review')
  mkdirSync(pack, { recursive: true })
  writeFileSync(join(pack, 'rules.md'), '# Review rules\n')

  writeFileSync(
    join(pack, '1.0.0.json'),
    JSON.stringify({
      schema: 1,
      name: 'review',
      version: '1.0.0',
      resources: [{ kind: 'instructions', path: 'rules.md' }],
    }),
  )

  const alias = join(directory('atlas-alias-'), 'checkout')
  symlinkSync(cwd, alias, 'dir')
  profile(link, ['codex'])
  const scope = ['--scope', 'user', '--home', link]
  const run = runner(cwd)

  for (const descriptor of [
    './catalog/review/1.0.0.json',
    './catalog/review/1.0.0.json',
    join(alias, 'catalog/review/1.0.0.json'),
  ]) {
    const added = run('add', descriptor, ...scope)
    expect(added.stderr).toBe('')
    expect(added.code).toBe(0)
  }

  // The same spelling reuses its source. Another spelling registers its own, as main does.
  const manifest = json(join(link, '.atlas/atlas.json'))
  expect(Object.keys(manifest.sources)).toHaveLength(2)
  expect(Object.keys(manifest.packs)).toHaveLength(2)
})

test('a direct pack add reuses its generated source only for the same spelling, as main does', () => {
  const project = directory('atlas-project-')

  catalogPack(join(project, 'catalog'), 'notes', '1.0.0', [
    { kind: 'instructions', path: 'rules.md' },
  ])

  writeFileSync(join(project, 'catalog/notes/rules.md'), '# Notes rules\n')
  const run = runner(project)
  expect(run('init').code).toBe(0)

  writeFileSync(
    join(project, 'atlas.json'),
    JSON.stringify({
      ...json(join(project, 'atlas.json')),
      sources: { 'local-team': 'catalog' },
    }),
  )

  expect(run('add', './catalog/notes/1.0.0.json').code).toBe(0)
  const packs = Object.keys(json(join(project, 'atlas.json')).packs)

  expect(packs).toContainEqual(
    expect.stringMatching(/^local-[a-f0-9]{12}\/notes$/),
  )

  expect(packs).not.toContain('local-team/notes')

  // Inside the home a route keeps the folder names it was given. Like main, each
  // spelling gets its own source, and the same spelling's next version replaces its pin.
  const { real, link } = linkedHome()
  const catalog = join(real, 'work/catalog')

  catalogPack(catalog, 'notes', '1.0.0', [
    { kind: 'instructions', path: 'rules-1.md' },
  ])

  writeFileSync(join(catalog, 'notes/rules-1.md'), '# Notes one\n')

  catalogPack(catalog, 'notes', '2.0.0', [
    { kind: 'instructions', path: 'rules-2.md' },
  ])

  writeFileSync(join(catalog, 'notes/rules-2.md'), '# Notes two\n')
  symlinkSync('catalog', join(real, 'work/alias'), 'dir')
  profile(link, ['codex'])
  const scope = ['--scope', 'user', '--home', link]
  const user = runner(join(real, 'work'))
  expect(user('add', './catalog/notes/1.0.0.json', ...scope).code).toBe(0)
  expect(user('add', './catalog/notes/2.0.0.json', ...scope).code).toBe(0)
  let manifest = json(join(real, '.atlas/atlas.json'))

  expect(manifest.sources).toEqual({
    [`local-${createHash('sha256').update('work/catalog').digest('hex').slice(0, 12)}`]:
      'work/catalog',
  })

  expect(Object.values(manifest.packs)).toEqual([
    expect.objectContaining({ version: '2.0.0' }),
  ])

  expect(user('add', './alias/notes/1.0.0.json', ...scope).code).toBe(0)
  manifest = json(join(real, '.atlas/atlas.json'))

  expect(Object.values(manifest.sources).sort()).toEqual([
    'work/alias',
    'work/catalog',
  ])
})

test('a direct pack add keeps its generated source and never adopts a named one', () => {
  const project = directory('atlas-project-')

  catalogPack(join(project, 'catalog'), 'notes', '1.0.0', [
    { kind: 'instructions', path: 'rules.md' },
  ])

  writeFileSync(join(project, 'catalog/notes/rules.md'), '# Notes rules\n')
  const run = runner(project)
  expect(run('init').code).toBe(0)

  writeFileSync(
    join(project, 'atlas.json'),
    JSON.stringify({
      ...json(join(project, 'atlas.json')),
      sources: { team: 'catalog' },
    }),
  )

  expect(run('add', './catalog/notes/1.0.0.json').code).toBe(0)
  const packs = Object.keys(json(join(project, 'atlas.json')).packs)

  expect(packs).toContainEqual(
    expect.stringMatching(/^local-[a-f0-9]{12}\/notes$/),
  )

  expect(packs).not.toContain('team/notes')

  const { real, link } = linkedHome()
  const cwd = directory('atlas-cwd-')

  catalogPack(join(cwd, 'catalog'), 'notes', '1.0.0', [
    { kind: 'instructions', path: 'rules.md' },
  ])

  writeFileSync(join(cwd, 'catalog/notes/rules.md'), '# Notes rules\n')
  const alias = join(directory('atlas-alias-'), 'checkout')
  symlinkSync(cwd, alias, 'dir')
  profile(link, ['codex'])
  const scope = ['--scope', 'user', '--home', link]
  const user = runner(cwd)
  expect(user('source', 'add', 'team', './catalog', ...scope).code).toBe(0)

  for (const descriptor of [
    './catalog/notes/1.0.0.json',
    join(alias, 'catalog/notes/1.0.0.json'),
  ]) {
    const added = user('add', descriptor, ...scope)
    expect(added.stderr).toBe('')
    expect(added.code).toBe(0)
  }

  const selected = Object.keys(json(join(real, '.atlas/atlas.json')).packs)
  expect(selected).toHaveLength(2)
  for (const name of selected)
    expect(name).toMatch(/^local-[a-f0-9]{12}\/notes$/)
})
