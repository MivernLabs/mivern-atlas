import {
  readdirSync,
  existsSync,
  mkdirSync,
  symlinkSync,
  writeFileSync,
  rmSync,
  readFileSync,
} from 'node:fs'
import { join, dirname } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  linkedHomeSupport,
  withoutAccess,
} from '../../support/index.ts'

const { removeFixtures, directory } = homesSupport
const { linkedHome, skill, runner, json, profile, root } = linkedHomeSupport

afterEach(removeFixtures)

test('legacy skill routes keep their recorded host route through a linked home and .agents link', () => {
  const { real, link } = linkedHome()
  const cwd = directory('atlas-cwd-')
  skill(cwd)
  mkdirSync(join(real, 'dotfiles/agents'), { recursive: true })
  symlinkSync('dotfiles/agents', join(real, '.agents'), 'dir')
  const run = runner(cwd)
  const scope = ['--scope', 'user', '--home', link]
  // Sync installs codex because the profile pins it. Routes in the lock do not
  // count as this machine's install records.
  profile(link, ['codex'])

  expect(
    run('skill', 'add', './review-check', ...scope, '--host', 'codex').code,
  ).toBe(0)

  const state = join(real, '.atlas')
  const installs = join(state, 'skill-installs.json')

  expect(json(installs).skills['review-check']).toEqual([
    expect.objectContaining({
      requested: '.agents/skills/review-check',
      destination: 'dotfiles/agents/skills/review-check',
    }),
  ])

  // Older versions stored absolute routes: the host route as spelled and its resolved destination.
  const legacy = [
    [
      join(link, '.agents/skills/review-check'),
      join(real, 'dotfiles/agents/skills/review-check'),
    ],
    [
      join(real, '.agents/skills/review-check'),
      join(real, 'dotfiles/agents/skills/review-check'),
    ],
    [
      join(link, '.agents/skills/review-check'),
      join(link, '.agents/skills/review-check'),
    ],
  ]

  for (const [requested, destination] of legacy) {
    const lockPath = join(state, 'atlas.skills.lock.json')
    const lock = json(lockPath)
    lock.skills['review-check'].paths = [{ requested, destination }]
    writeFileSync(lockPath, JSON.stringify(lock))
    rmSync(installs)
    const synced = run('sync', ...scope)
    expect(synced.stderr).toBe('')
    expect(synced.code).toBe(0)

    expect(synced.stdout).not.toContain(
      'Skipped legacy skill paths outside this home.',
    )

    expect(synced.stdout).not.toContain('recorded route changed')

    expect(json(installs).skills['review-check']).toEqual([
      expect.objectContaining({
        requested: '.agents/skills/review-check',
        destination: 'dotfiles/agents/skills/review-check',
      }),
    ])

    expect(readFileSync(lockPath, 'utf8')).not.toContain('paths')
    expect(run('doctor', ...scope).code).toBe(0)
  }
})

// Without a profile pin, codex is not active, so sync skips the selection. The
// lock keeps the route an older version listed while its copy exists, and
// skill remove still finds that copy. A route in the lock shows no install on
// this machine, so skill remove keeps the copy and prints its delete command.
test('a legacy route for an inactive host stays in the lock until skill remove handles its copy', () => {
  const { real, link } = linkedHome()
  const cwd = directory('atlas-cwd-')
  skill(cwd)
  const run = runner(cwd)
  const scope = ['--scope', 'user', '--home', link]

  expect(
    run('skill', 'add', './review-check', ...scope, '--host', 'codex').code,
  ).toBe(0)

  const state = join(real, '.atlas')
  const lockPath = join(state, 'atlas.skills.lock.json')
  const installs = join(state, 'skill-installs.json')
  const copy = join(real, '.agents/skills/review-check')
  const lock = json(lockPath)
  const legacy = { requested: join(link, '.agents/skills/review-check') }

  lock.skills['review-check'].paths = [
    { ...legacy, destination: legacy.requested },
  ]

  writeFileSync(lockPath, JSON.stringify(lock))
  rmSync(installs)
  const synced = run('sync', ...scope)
  expect(synced.stderr).toBe('')
  expect(synced.stdout).toContain('Skipped review-check')
  expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)

  expect(json(lockPath).skills['review-check'].paths).toEqual([
    {
      requested: '.agents/skills/review-check',
      destination: '.agents/skills/review-check',
    },
  ])

  expect(existsSync(installs)).toBe(false)
  expect(run('doctor', ...scope).code).toBe(0)
  const removed = run('skill', 'remove', 'review-check', ...scope)
  expect(removed.stderr).toBe('')

  expect(removed.stdout).toContain(
    `because this machine has no record that Atlas created it. Removed the .atlas-skill.json file that Atlas added to it.\nTo delete it, run:\n  ${folderDeleteCommand(copy)}`,
  )

  expect(readdirSync(copy)).toEqual(['SKILL.md'])
  expect(json(lockPath).skills).toEqual({})
})

// Removing one skill must not turn another skill's legacy lock route into an
// install record, which would make sync install it for an inactive host.
test('skill remove keeps legacy lock routes of other skills out of the install records', () => {
  const { real, link } = linkedHome()
  const cwd = directory('atlas-cwd-')
  skill(cwd)
  const second = join(cwd, 'second')
  mkdirSync(second)

  writeFileSync(
    join(second, 'SKILL.md'),
    readFileSync(join(cwd, 'review-check/SKILL.md'), 'utf8').replace(
      'name: review-check',
      'name: second',
    ),
  )

  profile(link, [])
  const run = runner(cwd)
  const scope = ['--scope', 'user', '--home', link]

  const add = (path: string, host: string) =>
    run('skill', 'add', path, ...scope, '--host', host).code

  expect(add('./review-check', 'codex')).toBe(0)
  expect(add('./second', 'claude')).toBe(0)
  const state = join(real, '.atlas')
  const lockPath = join(state, 'atlas.skills.lock.json')
  const installs = join(state, 'skill-installs.json')
  const copy = join(real, '.agents/skills/review-check')
  const lock = json(lockPath)
  const route = join(link, '.agents/skills/review-check')
  lock.skills['review-check'].paths = [{ requested: route, destination: route }]
  writeFileSync(lockPath, JSON.stringify(lock))
  const local = json(installs)
  delete local.skills['review-check']
  writeFileSync(installs, JSON.stringify(local))
  rmSync(copy, { recursive: true })
  expect(run('skill', 'remove', 'second', ...scope).code).toBe(0)
  expect(json(installs).skills).toEqual({})
  const synced = run('sync', ...scope)
  expect(synced.stdout).toContain('Skipped review-check')
  expect(existsSync(copy)).toBe(false)
})

test('a skill added through a linked folder keeps its spelled source in both scopes', () => {
  const project = directory('atlas-project-')
  skill(join(project, 'real-shared'))
  symlinkSync('real-shared', join(project, 'shared'), 'dir')
  const run = runner(project)
  expect(run('init').code).toBe(0)
  const add = ['skill', 'add', './shared/review-check', '--host', 'codex']
  expect(run(...add).code).toBe(0)

  expect(
    json(join(project, 'atlas.skills.lock.json')).skills['review-check'].source,
  ).toBe('path:shared/review-check')

  rmSync(join(project, '.atlas/skill-cache'), { recursive: true })
  expect(run('sync').code).toBe(0)
  expect(run(...add).stdout).toContain('current:')

  const { real, link } = linkedHome()
  const work = join(real, 'work')
  skill(join(work, 'real-shared'))
  symlinkSync('real-shared', join(work, 'shared'), 'dir')
  profile(link, ['codex'])
  const user = runner(work)
  const scope = ['--scope', 'user', '--home', link]
  expect(user(...add, ...scope).code).toBe(0)
  const state = join(real, '.atlas')

  expect(
    json(join(state, 'atlas.skills.json')).skills['review-check'].request,
  ).toBe('./work/shared/review-check')

  expect(
    json(join(state, 'atlas.skills.lock.json')).skills['review-check'].source,
  ).toBe('path:work/shared/review-check')

  // Without the cache, sync reads the skill again from its recorded source.
  rmSync(join(state, 'skill-cache'), { recursive: true })
  const synced = runner(project)('sync', ...scope)
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)
  expect(user(...add, ...scope).stdout).toContain('current:')
})

test('a local skill added under one spelling of the home syncs under another', () => {
  const base = directory('atlas-spelling-')
  const real = join(base, 'homes/actual/me')
  const link = join(base, 'links/me')
  mkdirSync(real, { recursive: true })
  mkdirSync(dirname(link), { recursive: true })
  symlinkSync(real, link, 'dir')
  const sibling = join(base, 'homes/actual/sibling')
  skill(sibling)
  profile(link, ['codex'])

  expect(
    runner(sibling)(
      'skill',
      'add',
      './review-check',
      '--scope',
      'user',
      '--home',
      link,
      '--host',
      'codex',
    ).code,
  ).toBe(0)

  for (const home of [real, link]) {
    rmSync(join(real, '.atlas/skill-cache'), { recursive: true, force: true })
    const synced = runner(base)('sync', '--scope', 'user', '--home', home)
    expect(synced.stderr).toBe('')
    expect(synced.code).toBe(0)
  }

  // The route leaves the home, so it is stored from the home's resolved path.
  expect(
    json(join(real, '.atlas/atlas.skills.json')).skills['review-check'].request,
  ).toBe('./../sibling/review-check')
})

test.skipIf(root)(
  'a foreign legacy skill route under a folder Atlas may not search is skipped',
  () => {
    const home = directory('atlas-plain-home-')
    const cwd = directory('atlas-cwd-')
    const locked = directory('atlas-locked-')
    skill(cwd)
    const run = runner(cwd)
    const scope = ['--scope', 'user', '--home', home]

    expect(
      run('skill', 'add', './review-check', ...scope, '--host', 'codex').code,
    ).toBe(0)

    const lockPath = join(home, '.atlas/atlas.skills.lock.json')
    const lock = json(lockPath)
    const old = join(locked, 'old-home/.agents/skills/review-check')
    lock.skills['review-check'].paths = [{ requested: old, destination: old }]
    writeFileSync(lockPath, JSON.stringify(lock))
    rmSync(join(home, '.atlas/skill-installs.json'))

    withoutAccess(locked, () => {
      for (const args of [['sync', '--dry-run'], ['sync']]) {
        const result = run(...args, ...scope)
        expect(result.stderr).toBe('')
        expect(result.code).toBe(0)

        expect(result.stdout).toContain(
          'Skipped legacy skill paths outside this home.',
        )
      }
    })
  },
)

test('the same skill folder reached through a linked parent and its real path is one source', () => {
  const project = directory('atlas-project-')
  skill(join(project, 'real-shared'))
  symlinkSync('real-shared', join(project, 'shared'), 'dir')
  const run = runner(project)
  expect(run('init').code).toBe(0)

  expect(
    run('skill', 'add', './shared/review-check', '--host', 'codex').code,
  ).toBe(0)

  const again = run(
    'skill',
    'add',
    './real-shared/review-check',
    '--host',
    'codex',
  )

  expect(again.stderr).toBe('')
  expect(again.stdout).toContain('current:')

  expect(
    json(join(project, 'atlas.skills.lock.json')).skills['review-check'].source,
  ).toBe('path:shared/review-check')

  expect(
    json(join(project, 'atlas.skills.json')).skills['review-check'].request,
  ).toBe('./shared/review-check')

  const { real, link } = linkedHome()
  skill(join(real, 'work/real-shared'))
  symlinkSync('real-shared', join(real, 'work/shared'), 'dir')
  const user = runner(join(real, 'work'))
  const scope = ['--scope', 'user', '--home', link, '--host', 'codex']
  expect(user('skill', 'add', './shared/review-check', ...scope).code).toBe(0)

  const respelled = runner(real)(
    'skill',
    'add',
    join(link, 'work/real-shared/review-check'),
    ...scope,
  )

  expect(respelled.stderr).toBe('')
  expect(respelled.stdout).toContain('current:')

  expect(
    json(join(real, '.atlas/atlas.skills.lock.json')).skills['review-check']
      .source,
  ).toBe('path:work/shared/review-check')
})
