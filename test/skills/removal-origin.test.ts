import { join } from 'node:path'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test, homeTest } = homesSupport

const { fixture, homeFixture, localSkill, run, instructions } = skillsSupport

const marker = '.atlas-skill.json'

function json(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function success(cwd: string, ...args: string[]) {
  const result = run(cwd, ...args)
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)

  return result.stdout
}

// A folder the user made, identical to the skill, that skill add adopts.
function userFolder(base: string) {
  const folder = join(base, 'review-check')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), instructions)

  return folder
}

// Rewrites a marker in the form Atlas 0.2.0 wrote, which has no origin field.
function releasedMarker(folder: string) {
  const { source, revision, sha256 } = json(join(folder, marker))

  writeFileSync(
    join(folder, marker),
    JSON.stringify({ source, revision, sha256 }) + '\n',
  )
}

// A clone holds the committed files and none of this machine's state.
function clone(cwd: string) {
  const copy = fixture()

  for (const path of [
    'atlas.json',
    'atlas.lock.json',
    'AGENTS.md',
    'atlas.skills.json',
    'atlas.skills.lock.json',
    'review-check',
    '.agents',
  ])
    if (existsSync(join(cwd, path)))
      cpSync(join(cwd, path), join(copy, path), { recursive: true })

  mkdirSync(join(copy, '.atlas'))

  return copy
}

const unmarked = 'Removed the .atlas-skill.json file that Atlas added to it.'

test('skill add records adoption in the marker, so a clone keeps the adopted folder', () => {
  const cwd = fixture()
  userFolder(join(cwd, '.agents/skills'))
  localSkill(cwd)
  success(cwd, 'init')
  expect(success(cwd, 'skill', 'add', './review-check')).toContain('adopt:')
  const folder = join(cwd, '.agents/skills/review-check')
  expect(json(join(folder, marker))).toMatchObject({ adopted: true })

  const copy = clone(cwd)
  success(copy, 'sync')
  const removed = success(copy, 'skill', 'remove', 'review-check')
  expect(removed).toContain('because it existed before Atlas adopted it.')
  expect(removed).toContain(unmarked)

  expect(readdirSync(join(copy, '.agents/skills/review-check'))).toEqual([
    'SKILL.md',
  ])

  // A copy Atlas created carries no origin field, so the clone removes it.
  const created = fixture()
  localSkill(created)
  success(created, 'init')
  success(created, 'skill', 'add', './review-check', '--host', 'codex')

  expect(
    json(join(created, '.agents/skills/review-check', marker)),
  ).not.toHaveProperty('adopted')

  const createdClone = clone(created)
  success(createdClone, 'sync')
  success(createdClone, 'skill', 'remove', 'review-check')

  expect(existsSync(join(createdClone, '.agents/skills/review-check'))).toBe(
    false,
  )
})

test.each([false, true])(
  'skill remove keeps a replacement folder that copies the marker of a copy Atlas created (synced: %p)',
  (synced) => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    const folder = join(cwd, '.agents/skills/review-check')
    const ownership = readFileSync(join(folder, marker), 'utf8')
    renameSync(folder, join(cwd, 'previous'))
    userFolder(join(cwd, '.agents/skills'))
    writeFileSync(join(folder, marker), ownership)

    // Sync records the replacement as adopted, because this machine's record
    // names another folder.
    if (synced) success(cwd, 'sync')

    const removed = success(cwd, 'skill', 'remove', 'review-check')

    if (synced) {
      expect(removed).toContain('because it existed before Atlas adopted it.')
      expect(readdirSync(folder)).toEqual(['SKILL.md'])
    } else {
      expect(removed).toContain('because Atlas could not verify its ownership.')
      expect(readdirSync(folder).sort()).toEqual([marker, 'SKILL.md'])
    }
  },
)

test.each([
  ['missing', 'new'],
  ['missing', 'released'],
  ['stale', 'new'],
  ['stale', 'released'],
])(
  'skill remove with a %s lock entry keeps the adoption of a %s marker',
  (kind, form) => {
    const cwd = fixture()
    const folder = userFolder(join(cwd, '.agents/skills'))
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')

    if (form === 'released') releasedMarker(folder)

    const path = join(cwd, 'atlas.skills.lock.json')
    const lock = json(path)

    if (kind === 'missing') delete lock.skills['review-check']
    else lock.skills['review-check'].selection = 'a'.repeat(64)

    writeFileSync(path, JSON.stringify(lock))
    const first = success(cwd, 'skill', 'remove', 'review-check')
    expect(first).toContain('because it existed before Atlas adopted it.')
    expect(first).toContain(unmarked)
    expect(readdirSync(folder)).toEqual(['SKILL.md'])

    expect(
      success(cwd, 'skill', 'add', './review-check', '--host', 'codex'),
    ).toContain('adopt:')

    success(cwd, 'skill', 'remove', 'review-check')
    expect(readdirSync(folder)).toEqual(['SKILL.md'])
    expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)
  },
)

homeTest.each(['new', 'released'])(
  'skill remove --host keeps the adoption of a %s marker that a linked host still reads',
  (form) => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    const folder = userFolder(join(home, '.agents/skills'))
    localSkill(cwd)
    success(cwd, 'init', ...scope)

    success(
      cwd,
      ...['skill', 'add', join(cwd, 'review-check'), ...scope],
      ...['--host', 'codex', '--host', 'claude'],
    )

    if (form === 'released') releasedMarker(folder)

    renameSync(join(home, '.claude/skills'), join(home, 'previous-claude'))

    symlinkSync(
      join(home, '.agents/skills'),
      join(home, '.claude/skills'),
      'dir',
    )

    const removed = success(
      cwd,
      ...['skill', 'remove', 'review-check', '--host', 'codex', ...scope],
    )

    expect(removed).toContain('because other selected hosts read it.')
    expect(json(join(folder, marker))).toMatchObject({ adopted: true })
    success(cwd, 'sync', ...scope)
    const all = success(cwd, 'skill', 'remove', 'review-check', ...scope)
    expect(all).toContain('because it existed before Atlas adopted it.')
    expect(readdirSync(folder)).toEqual(['SKILL.md'])
  },
)

test('a marker without the origin field follows this machine record, then the marker alone', () => {
  // The record says Atlas adopted the copy.
  const adopted = fixture()
  const folder = userFolder(join(adopted, '.agents/skills'))
  localSkill(adopted)
  success(adopted, 'init')
  success(adopted, 'skill', 'add', './review-check', '--host', 'codex')
  releasedMarker(folder)
  const kept = success(adopted, 'skill', 'remove', 'review-check')
  expect(kept).toContain('because it existed before Atlas adopted it.')
  expect(readdirSync(folder)).toEqual(['SKILL.md'])

  // The record says Atlas installed the copy.
  const installed = fixture()
  localSkill(installed)
  success(installed, 'init')
  success(installed, 'skill', 'add', './review-check', '--host', 'codex')
  success(installed, 'skill', 'remove', 'review-check')
  expect(existsSync(join(installed, '.agents/skills/review-check'))).toBe(false)
})
