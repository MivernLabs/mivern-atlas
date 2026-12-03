import { createHash } from 'node:crypto'
import { join, dirname, relative, sep } from 'node:path'
import {
  writeFileSync,
  rmSync,
  renameSync,
  mkdirSync,
  symlinkSync,
  existsSync,
} from 'node:fs'
import { afterEach, test, expect } from 'bun:test'
import { portablePath } from '../../../src/files/index.ts'
import { terminalSymbols } from '../../../src/terminal/index.ts'
import { homesSupport, linkedHomeSupport } from '../../support/index.ts'

const { removeFixtures, directory } = homesSupport
const { json, skill, profile, runner, catalogPack } = linkedHomeSupport

afterEach(removeFixtures)

function selectionDigest(request: string, from?: string) {
  return createHash('sha256')
    .update(JSON.stringify([request, null, null, null, from ?? null]))
    .digest('hex')
}

// Rewrite a personal skill record the way an earlier Atlas stored it.
function recordSkill(
  state: string,
  installed: string,
  name: string,
  selection: { request: string; from?: string },
  source: string,
) {
  const selections = json(join(state, 'atlas.skills.json'))
  selections.skills[name] = { ...selections.skills[name], ...selection }
  writeFileSync(join(state, 'atlas.skills.json'), JSON.stringify(selections))
  const lock = json(join(state, 'atlas.skills.lock.json'))

  Object.assign(lock.skills[name], {
    source,
    selection: selectionDigest(selection.request, selection.from),
  })

  writeFileSync(join(state, 'atlas.skills.lock.json'), JSON.stringify(lock))
  const marker = join(installed, '.atlas-skill.json')
  writeFileSync(marker, JSON.stringify({ ...json(marker), source }) + '\n')
  rmSync(join(state, 'skill-cache'), { recursive: true })
}

test('skill sources stored from the resolved home read back without the cache', () => {
  const base = directory('atlas-depth-')
  const real = join(base, 'real/h')
  const link = join(base, 'links/deeper/h')
  mkdirSync(real, { recursive: true })
  mkdirSync(dirname(link), { recursive: true })
  symlinkSync(real, link, 'dir')
  const shared = join(base, 'real/shared')
  skill(shared)
  const scope = ['--scope', 'user', '--home', link]
  const state = join(real, '.atlas')
  const installed = join(real, '.agents/skills/review-check')
  profile(link, ['codex'])

  expect(
    runner(shared)(
      'skill',
      'add',
      './review-check',
      ...scope,
      '--host',
      'codex',
    ).code,
  ).toBe(0)

  // Earlier versions stored routes that leave the home relative to its resolved path.
  recordSkill(
    state,
    installed,
    'review-check',
    { request: './../shared/review-check' },
    'path:../shared/review-check',
  )

  const synced = runner(base)('sync', ...scope)
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)

  const again = runner(shared)(
    'skill',
    'add',
    './review-check',
    ...scope,
    '--host',
    'codex',
  )

  expect(again.stderr).toBe('')
  expect(again.stdout).toContain('current:')

  const project = join(base, 'real/project')
  mkdirSync(join(project, 'catalog/local/skills'), { recursive: true })

  writeFileSync(
    join(project, 'atlas.json'),
    JSON.stringify({ schema: 1, packs: {}, sources: { team: 'catalog' } }),
  )

  writeFileSync(
    join(project, 'catalog/local/1.0.0.json'),
    JSON.stringify({
      schema: 1,
      name: 'local',
      version: '1.0.0',
      resources: [{ kind: 'skill', path: 'skills/local-review' }],
    }),
  )

  mkdirSync(join(project, 'catalog/local/skills/local-review'))

  writeFileSync(
    join(project, 'catalog/local/skills/local-review/SKILL.md'),
    '---\nname: local-review\ndescription: Catalog fixture.\n---\n\nBody.\n',
  )

  expect(
    runner(project)(
      'skill',
      'add',
      'team/local@1.0.0',
      ...scope,
      '--host',
      'codex',
    ).code,
  ).toBe(0)

  recordSkill(
    state,
    join(real, '.agents/skills/local-review'),
    'local-review',
    { request: 'team/local@1.0.0', from: '../project' },
    'catalog:../project/catalog:local/skills/local-review',
  )

  const catalog = runner(base)('sync', ...scope)
  expect(catalog.stderr).toBe('')
  expect(catalog.code).toBe(0)
})

// A home behind a link, either on the home itself or on a parent folder.
function homeLayouts() {
  const own = directory('atlas-own-link-')
  mkdirSync(join(own, 'real/h'), { recursive: true })
  mkdirSync(join(own, 'links'))
  symlinkSync(join(own, 'real/h'), join(own, 'links/h'), 'dir')
  const parent = directory('atlas-parent-link-')
  mkdirSync(join(parent, 'real/h'), { recursive: true })
  symlinkSync(join(parent, 'real'), join(parent, 'links'), 'dir')

  return [
    { base: own, link: join(own, 'links/h'), real: join(own, 'real/h') },
    {
      base: parent,
      link: join(parent, 'links/h'),
      real: join(parent, 'real/h'),
    },
  ]
}

// Each home layout runs Atlas about eight times. A Windows runner starts
// each process in up to a second, which can pass the default 5 seconds.
test('skill sources an earlier version recorded through the home link read back without the cache', () => {
  for (const { base, link, real } of homeLayouts()) {
    const scope = ['--scope', 'user', '--home', link]
    const state = join(real, '.atlas')
    profile(link, ['codex'])
    const folder = join(link, 'work/abs')
    skill(folder)
    const run = runner(base)

    expect(
      run(
        'skill',
        'add',
        join(folder, 'review-check'),
        ...scope,
        '--host',
        'codex',
      ).code,
    ).toBe(0)

    // Earlier versions related the path as given to the home's resolved path.
    const route = relative(real, join(folder, 'review-check'))
      .split(sep)
      .join('/')

    expect(route.startsWith('../')).toBe(true)

    recordSkill(
      state,
      join(real, '.agents/skills/review-check'),
      'review-check',
      { request: `./${route}` },
      `path:${route}`,
    )

    const synced = run('sync', ...scope)
    expect(synced.stderr).toBe('')
    expect(synced.code).toBe(0)

    expect(
      json(join(state, 'atlas.skills.lock.json')).skills['review-check'].source,
    ).toBe(`path:${route}`)

    const again = run(
      'skill',
      'add',
      join(folder, 'review-check'),
      ...scope,
      '--host',
      'codex',
    )

    expect(again.stderr).toBe('')
    expect(again.stdout).toContain('current:')

    const catalog = join(link, 'catalog')

    catalogPack(catalog, 'local', '1.0.0', [
      { kind: 'skill', path: 'skills/local-review' },
    ])

    mkdirSync(join(catalog, 'local/skills/local-review'), { recursive: true })

    writeFileSync(
      join(catalog, 'local/skills/local-review/SKILL.md'),
      '---\nname: local-review\ndescription: Catalog fixture.\n---\n\nBody.\n',
    )

    const manifest = json(join(state, 'atlas.json'))

    writeFileSync(
      join(state, 'atlas.json'),
      JSON.stringify({ ...manifest, sources: { team: catalog } }),
    )

    expect(
      run('skill', 'add', 'team/local@1.0.0', ...scope, '--host', 'codex').code,
    ).toBe(0)

    const source = `catalog:${relative(real, catalog).split(sep).join('/')}:local/skills/local-review`

    recordSkill(
      state,
      join(real, '.agents/skills/local-review'),
      'local-review',
      { request: 'team/local@1.0.0' },
      source,
    )

    const fromCatalog = run('sync', ...scope)
    expect(fromCatalog.stderr).toBe('')
    expect(fromCatalog.code).toBe(0)

    expect(
      json(join(state, 'atlas.skills.lock.json')).skills['local-review'].source,
    ).toBe(source)

    // Re-adding the unchanged skill keeps the recorded spelling.
    const readded = run(
      'skill',
      'add',
      'team/local@1.0.0',
      ...scope,
      '--host',
      'codex',
    )

    expect(readded.stderr).toBe('')
    expect(readded.stdout).toContain('current:')

    expect(
      json(join(state, 'atlas.skills.lock.json')).skills['local-review'].source,
    ).toBe(source)
  }
})

test('a catalog skill installs from a pack whose guidance resource is missing', () => {
  const project = directory('atlas-project-')

  catalogPack(join(project, 'catalog'), 'notes', '1.0.0', [
    { kind: 'instructions', path: 'missing.md' },
    { kind: 'skill', path: 'skills/notes-check' },
  ])

  mkdirSync(join(project, 'catalog/notes/skills/notes-check'), {
    recursive: true,
  })

  writeFileSync(
    join(project, 'catalog/notes/skills/notes-check/SKILL.md'),
    '---\nname: notes-check\ndescription: Notes.\n---\n\nBody.\n',
  )

  const run = runner(project)
  expect(run('init').code).toBe(0)

  writeFileSync(
    join(project, 'atlas.json'),
    JSON.stringify({
      ...json(join(project, 'atlas.json')),
      sources: { team: 'catalog' },
    }),
  )

  const added = run('skill', 'add', 'team/notes@1.0.0', '--host', 'codex')
  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)

  expect(existsSync(join(project, '.agents/skills/notes-check/SKILL.md'))).toBe(
    true,
  )
})

test('personal sync names the project manifest for an uncached catalog skill', () => {
  const home = directory('atlas-home-')
  const project = directory('atlas-catalog-project-')
  const elsewhere = directory('atlas-other-project-')
  const manifest = join(project, '.atlas/atlas.json')
  const catalog = join(project, 'catalog')
  const scope = ['--scope', 'user', '--home', home]
  profile(home, ['codex'])
  mkdirSync(dirname(manifest))

  writeFileSync(
    manifest,
    '{"schema":2,"packs":{},"sources":{"team":"catalog"}}',
  )

  catalogPack(catalog, 'notes', '1.0.0', [
    { kind: 'skill', path: 'review-check' },
  ])

  skill(join(catalog, 'notes'))

  expect(
    runner(project)(
      'skill',
      'add',
      'team/notes@1.0.0',
      ...scope,
      '--host',
      'codex',
    ).code,
  ).toBe(0)

  renameSync(join(home, '.atlas/skill-cache'), join(home, 'saved-skill-cache'))
  writeFileSync(manifest, '{')

  for (const [cwd, label] of [
    [elsewhere, portablePath(manifest)],
    [project, '.atlas/atlas.json'],
  ] as const) {
    const result = runner(cwd)('sync', ...scope)

    expect(result.code).toBe(1)

    expect(result.stderr.trimEnd().split('\n')).toContain(
      `${terminalSymbols().fail} Skill "review-check" did not sync. ${label} is not valid JSON.`,
    )
  }
})
