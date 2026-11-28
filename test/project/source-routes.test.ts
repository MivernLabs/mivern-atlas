import { join } from 'node:path'
import { symlinkSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { afterEach, test, expect } from 'bun:test'
import { homesSupport, schemaSupport } from '../support/index.ts'

const { removeFixtures, directory } = homesSupport
const { runner, read, layout5, main5, put, hash } = schemaSupport

afterEach(removeFixtures)

test('source add stops on a source path that links to itself, as main does', () => {
  const home = directory('atlas-home-')
  const run = runner(home)
  expect(run('init', '--scope', 'user', '--home', home).code).toBe(0)
  const before = read(join(home, '.atlas/atlas.json'))
  symlinkSync('loop', join(home, 'loop'))

  const added = run(
    'source',
    'add',
    'loop',
    './loop',
    '--scope',
    'user',
    '--home',
    home,
  )

  expect(added.code).toBe(1)
  expect(added.stderr).toContain('ELOOP')
  expect(read(join(home, '.atlas/atlas.json'))).toBe(before)
})

test('a direct add whose generated name another route now holds picks the next free name', () => {
  const { base, real, state, scope } = layout5(main5.direct)
  const run = runner(join(base, 'links/deeper/x'))
  // The upgrade keeps local-518e08c8dd1a but stores the route to its folder from the real home.
  expect(run('update', ...scope).code).toBe(0)
  // A descriptor whose route from the real home is the old text, so it hashes to that name.
  const other = join(base, 'real/x/direct/plans')

  put(
    join(other, '3.0.0.json'),
    '{"schema":1,"name":"plans","version":"3.0.0","resources":[{"kind":"instructions","path":"three.md"}]}',
  )

  put(join(other, 'three.md'), '# Plans three\n')

  const added = runner(join(base, 'real/x'))(
    'add',
    './direct/plans/3.0.0.json',
    ...scope,
  )

  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)
  const next = `local-${hash('../x/direct\n1').slice(0, 12)}`

  expect(JSON.parse(read(join(state, 'atlas.json'))).sources).toEqual({
    'local-518e08c8dd1a': '../../links/deeper/x/direct',
    [next]: '../x/direct',
  })

  expect(read(join(real, '.codex/AGENTS.md'))).toContain('# Plans three')
})

test('the duplicate source warning names each scope that holds the old selection', () => {
  const project = directory('atlas-project-')

  put(
    join(project, 'catalog/notes/1.0.0.json'),
    JSON.stringify({
      schema: 1,
      name: 'notes',
      version: '1.0.0',
      resources: [{ kind: 'instructions', path: 'rules.md' }],
    }),
  )

  put(join(project, 'catalog/notes/rules.md'), '# Notes\n')
  mkdirSync(join(project, 'feature'))
  const run = runner(project)
  expect(run('init').code).toBe(0)

  // An older generated name for the same route, selected in the feature scope.
  expect(
    run('add', './catalog/notes/1.0.0.json', '--path', 'feature').code,
  ).toBe(0)

  const manifest = JSON.parse(read(join(project, 'atlas.json')))
  const [current] = Object.keys(manifest.sources)
  const old = 'local-aaaaaaaaaaaa'
  const pin = manifest.scopes.feature.packs[`${current}/notes`]

  writeFileSync(
    join(project, 'atlas.json'),
    JSON.stringify({
      ...manifest,
      sources: { [old]: 'catalog' },
      packs: { ...manifest.packs, [`${old}/notes`]: pin },
      scopes: { feature: { packs: { [`${old}/notes`]: pin } } },
    }),
  )

  rmSync(join(project, 'atlas.lock.json'))
  mkdirSync(join(project, 'other'))
  const added = run('add', './catalog/notes/1.0.0.json', '--path', 'other')
  expect(added.stderr).toBe('')

  // One command for each scope that still selects the old source.
  expect(added.stdout).toContain(
    `Run atlas remove ${old}/notes and atlas remove ${old}/notes --path feature to keep only the new source.`,
  )
})

test('source add stores local paths with forward slashes', () => {
  const home = directory('atlas-home-')
  const project = directory('atlas-project-')
  const catalog = join(home, '.atlas', 'catalog')
  const route = process.platform === 'win32' ? '.\\catalog' : './catalog'
  const run = runner(project, { HOME: home, USERPROFILE: home })

  mkdirSync(join(project, 'catalog'))
  expect(run('init').code).toBe(0)
  expect(run('source', 'add', 'team', route).code).toBe(0)

  expect(JSON.parse(read(join(project, 'atlas.json'))).sources.team).toBe(
    './catalog',
  )

  const scope = ['--scope', 'user', '--home', home]
  expect(run('init', ...scope).code).toBe(0)
  mkdirSync(catalog)
  expect(run('source', 'add', 'personal', catalog, ...scope).code).toBe(0)

  expect(
    JSON.parse(read(join(home, '.atlas', 'atlas.json'))).sources.personal,
  ).toBe('.atlas/catalog')
})
