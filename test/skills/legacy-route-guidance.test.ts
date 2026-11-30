import { join } from 'node:path'
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  homesSupport,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { test, directory } = homesSupport
const { fixture, homeFixture, localSkill, run } = skillsSupport

function json(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function bytes(folder: string) {
  return Object.fromEntries(
    readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .sort()
      .map((name) => [name, readFileSync(join(folder, name), 'utf8')]),
  )
}

// A personal lock from before 0.2.0 recorded the host route and the folder
// it led to, ~/old-skills/review-check. The user then moved the copy to
// ~/new-skills, pointed ~/.agents/skills there and replaced ~/old-skills with
// a link out of the home. The recorded destination now resolves outside the
// home, while the recorded host route still leads to the copy.
function movedLegacyRoute() {
  const cwd = fixture()
  const home = homeFixture()
  const outside = directory('atlas-outside-')
  const scope = ['--scope', 'user', '--home', home]
  localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  const added = run(
    cwd,
    'skill',
    'add',
    './review-check',
    '--host',
    'codex',
    ...scope,
  )

  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)

  const skills = join(home, '.agents/skills')
  const copy = join(home, 'new-skills/review-check')
  mkdirSync(join(home, 'new-skills'))
  renameSync(join(skills, 'review-check'), copy)
  rmSync(skills, { recursive: true })
  symlinkSync('../new-skills', skills, 'dir')
  cpSync(copy, join(outside, 'review-check'), { recursive: true })
  symlinkSync(outside, join(home, 'old-skills'), 'dir')

  const lockPath = join(home, '.atlas/atlas.skills.lock.json')
  const lock = json(lockPath)

  lock.skills['review-check'].paths = [
    {
      requested: join(skills, 'review-check'),
      destination: join(home, 'old-skills/review-check'),
    },
  ]

  writeFileSync(lockPath, JSON.stringify(lock))
  rmSync(join(home, '.atlas/skill-installs.json'))

  return {
    cwd,
    home,
    scope,
    copy,
    lockPath,
    outside: bytes(join(outside, 'review-check')),
  }
}

test('a legacy route whose destination left the home still protects the copy its host route reaches', () => {
  const { cwd, home, scope, copy, outside } = movedLegacyRoute()
  mkdirSync(join(home, '.claude'))
  symlinkSync(join(copy, 'SKILL.md'), join(home, '.claude/CLAUDE.md'), 'file')
  const before = bytes(copy)

  for (const args of [
    ['add', 'agent-workflow'],
    ['sync', '--dry-run'],
    ['sync'],
  ]) {
    const result = run(cwd, ...args, ...scope)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('overlaps skill path')
  }

  expect(bytes(copy)).toEqual(before)
  expect(bytes(join(home, 'old-skills/review-check'))).toEqual(outside)
})

// Without a host on this machine, sync skips the selection, and the lock keeps
// the legacy route while its copy exists, re-anchored at the folder the host
// route reaches now. Nothing outside the home changes.
test('sync keeps a legacy route whose destination left the home at the folder its host route reaches', () => {
  const { cwd, home, scope, copy, lockPath, outside } = movedLegacyRoute()
  const synced = run(cwd, 'sync', ...scope)
  expect(synced.code).toBe(0)
  expect(synced.stderr).toContain('Skipped review-check')

  // The old destination outside the home stays skipped.
  expect(synced.stderr).toContain(
    'Skipped legacy skill paths outside this home.',
  )

  expect(json(lockPath).skills['review-check'].paths).toEqual([
    {
      requested: '.agents/skills/review-check',
      destination: 'new-skills/review-check',
    },
  ])

  const removed = run(cwd, 'skill', 'remove', 'review-check', ...scope)
  expect(removed.code).toBe(0)

  expect(removed.stderr).toContain(
    'this machine has no record that Atlas created it',
  )

  expect(readdirSync(copy)).toContain('SKILL.md')
  expect(bytes(join(home, 'old-skills/review-check'))).toEqual(outside)
})

// When the host folder itself now leads out of the home, no form of the route
// stays inside it, so sync still skips the route and writes nothing there.
test('a legacy route whose host folder left the home stays skipped', () => {
  const { cwd, home, scope, lockPath, outside } = movedLegacyRoute()
  const skills = join(home, '.agents/skills')
  rmSync(skills)
  symlinkSync(join(home, 'old-skills'), skills, 'dir')
  const synced = run(cwd, 'sync', ...scope)
  expect(synced.code).toBe(0)

  expect(synced.stderr).toContain(
    'Skipped legacy skill paths outside this home.',
  )

  expect(json(lockPath).skills['review-check'].paths).toBeUndefined()
  expect(bytes(join(home, 'old-skills/review-check'))).toEqual(outside)
})

// A host folder that Atlas cannot resolve to a folder shows no copy, so the
// route stays skipped, as before, and no command fails on it.
test.each([
  ['a link to itself', (skills: string) => symlinkSync('skills', skills)],
  ['a file', (skills: string) => writeFileSync(skills, '')],
])('a legacy route whose host folder is %s stays skipped', (_, replace) => {
  const { cwd, home, scope, outside } = movedLegacyRoute()
  const skills = join(home, '.agents/skills')
  rmSync(skills)
  replace(skills)

  for (const args of [
    ['sync', '--dry-run'],
    ['sync'],
    ['skill', 'remove', 'review-check'],
  ]) {
    const result = run(cwd, ...args, ...scope)
    expect(result.stderr).not.toContain('Report this error')
    expect(result.code).toBe(0)
  }

  expect(bytes(join(home, 'old-skills/review-check'))).toEqual(outside)
})

// An entry at the copy path that is not a folder shows no copy either.
test.each([
  ['a link to itself', (copy: string) => symlinkSync('review-check', copy)],
  ['a file', (copy: string) => writeFileSync(copy, '')],
])('a legacy route whose copy path is %s stays skipped', (_, replace) => {
  const { cwd, scope, copy } = movedLegacyRoute()
  rmSync(copy, { recursive: true })
  replace(copy)

  for (const args of [['sync'], ['skill', 'remove', 'review-check']]) {
    const result = run(cwd, ...args, ...scope)
    expect(result.stderr).not.toContain('Report this error')
    expect(result.code).toBe(0)
  }
})

// A copy folder that Atlas may not search shows no copy, so the route stays
// skipped, as before.
test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'a legacy route whose copy folder Atlas may not search stays skipped',
  () => {
    const { cwd, home, scope } = movedLegacyRoute()

    withoutAccess(join(home, 'new-skills'), () => {
      for (const args of [['sync'], ['skill', 'remove', 'review-check']]) {
        const result = run(cwd, ...args, ...scope)
        expect(result.stderr).not.toContain('Report this error')
        expect(result.code).toBe(0)
      }
    })
  },
)

// Two host folders that now lead to one folder name one copy, so the lock
// keeps one route for it.
test('two legacy routes that now reach one copy keep one route', () => {
  const { cwd, home, scope, lockPath, outside } = movedLegacyRoute()
  const claude = join(home, '.claude/skills')
  mkdirSync(join(home, '.claude'))
  symlinkSync('../new-skills', claude, 'dir')
  symlinkSync(directory('atlas-outside-'), join(home, 'old-b'), 'dir')
  const lock = json(lockPath)

  lock.skills['review-check'].paths.push({
    requested: join(claude, 'review-check'),
    destination: join(home, 'old-b/review-check'),
  })

  writeFileSync(lockPath, JSON.stringify(lock))
  const synced = run(cwd, 'sync', ...scope)
  expect(synced.stderr).not.toContain('overlap')
  expect(synced.code).toBe(0)

  expect(json(lockPath).skills['review-check'].paths).toEqual([
    {
      requested: '.agents/skills/review-check',
      destination: 'new-skills/review-check',
    },
  ])

  expect(bytes(join(home, 'old-skills/review-check'))).toEqual(outside)
})

// skill remove reads the ownership file of the copy that a kept legacy route
// names. When the system refuses that read, remove stops with the path and
// the step, and keeps the copy.
test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'skill remove names a legacy copy it may not read and keeps it',
  () => {
    const { cwd, scope, copy } = movedLegacyRoute()
    const before = bytes(copy)

    withoutAccess(copy, () => {
      const removed = run(cwd, 'skill', 'remove', 'review-check', ...scope)
      expect(removed.code).toBe(1)
      expect(removed.stderr).not.toContain('Report this error')

      expect(removed.stderr).toContain(
        `Give your user read access to ${shownPath(copy)}, then rerun.`,
      )
    })

    expect(bytes(copy)).toEqual(before)
  },
)
