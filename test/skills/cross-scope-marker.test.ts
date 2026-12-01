import { join } from 'node:path'
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'

// Each case also runs with the home spelled through a link.
const { homeTest: test } = homesSupport
const { fixture, homeFixture, localSkill, run } = skillsSupport

// Every file below folder with its text.
function bytes(folder: string) {
  return Object.fromEntries(
    readdirSync(folder, { recursive: true, encoding: 'utf8' })
      .sort()
      .filter((name) => statSync(join(folder, name)).isFile())
      .map((name) => [name, readFileSync(join(folder, name), 'utf8')]),
  )
}

// The message names the copy by its resolved path, where the write lands.
function refused(result: ReturnType<typeof run>, copy: string) {
  const shown = shownPath(realpathSync(copy))
  expect(result.code).toBe(1)
  expect(result.stderr).toContain(`skill copy ${shown}`)

  expect(result.stderr).toContain(
    `If Atlas did not install that folder, delete ${shown}/.atlas-skill.json.`,
  )
}

function addSkill(cwd: string, ...scope: string[]) {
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
}

// A project in ~/repo installs a skill. A personal command cannot read the
// project's records, but the copy holds the ownership file.
function projectCopy() {
  const home = homeFixture()
  const project = join(home, 'repo')
  mkdirSync(project)
  const scope = ['--scope', 'user', '--home', home]
  localSkill(project)
  expect(run(project, 'init').code).toBe(0)
  addSkill(project)
  expect(run(project, 'init', ...scope).code).toBe(0)

  return {
    project,
    home,
    scope,
    copy: join(project, '.agents/skills/review-check'),
  }
}

function linkClaude(home: string, target: string) {
  mkdirSync(join(home, '.claude'), { recursive: true })
  symlinkSync(target, join(home, '.claude/CLAUDE.md'), 'file')
}

test('personal guidance linked into a project skill copy is refused', () => {
  const { project, home, scope, copy } = projectCopy()
  linkClaude(home, join(copy, 'SKILL.md'))
  const before = bytes(copy)

  for (const args of [
    ['add', 'agent-workflow'],
    ['sync', '--dry-run'],
    ['sync'],
  ])
    refused(run(project, ...args, ...scope), copy)

  expect(bytes(copy)).toEqual(before)
})

// A skill that fails to load lets sync write guidance (#116), but a marked
// copy still stops the whole command before it writes anything.
test('a partial personal sync still refuses guidance in a project skill copy', () => {
  const { project, home, scope, copy } = projectCopy()
  addSkill(project, ...scope)
  const lock = join(home, '.atlas/atlas.skills.lock.json')
  writeFileSync(lock, '{"schema":1,"skills":{}}\n')
  const partial = run(project, 'sync', ...scope)
  expect(partial.code).toBe(1)
  expect(partial.stderr).toContain('did not sync')

  linkClaude(home, join(copy, 'SKILL.md'))
  const before = bytes(copy)

  for (const args of [['sync', '--dry-run'], ['sync']]) {
    const result = run(project, ...args, ...scope)
    refused(result, copy)
    expect(result.stderr).not.toContain('did not sync')
  }

  expect(bytes(copy)).toEqual(before)
})

test('personal guidance linked below a project skill copy is refused', () => {
  const { project, home, scope, copy } = projectCopy()
  mkdirSync(join(copy, 'notes/deep'), { recursive: true })
  writeFileSync(join(copy, 'notes/deep/CLAUDE.md'), '')
  linkClaude(home, join(copy, 'notes/deep/CLAUDE.md'))
  const before = bytes(copy)

  refused(run(project, 'add', 'agent-workflow', ...scope), copy)
  expect(bytes(copy)).toEqual(before)
})

test('personal guidance linked next to a project skill copy is written', () => {
  const { project, home, scope } = projectCopy()
  const notes = join(project, '.agents/skills/notes')
  mkdirSync(notes)
  writeFileSync(join(notes, 'CLAUDE.md'), '')
  linkClaude(home, join(notes, 'CLAUDE.md'))

  const added = run(project, 'add', 'agent-workflow', ...scope)
  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)
  expect(readFileSync(join(notes, 'CLAUDE.md'), 'utf8')).toContain('agent')
})

// A project folder that lies inside a personal skill copy, at the root and
// in a path scope.
test('project guidance inside a personal skill copy is refused', () => {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)
  addSkill(cwd, ...scope)
  const copy = join(home, '.agents/skills/review-check')
  const before = bytes(copy)

  const inside = join(copy, 'notes')
  mkdirSync(inside)
  refused(run(inside, 'init'), copy)
  expect(readdirSync(inside)).toEqual([])

  const project = fixture()
  expect(run(project, 'init').code).toBe(0)
  mkdirSync(join(project, 'docs'))
  const moved = join(copy, 'repo')
  renameSync(project, moved)

  for (const args of [
    ['add', 'agent-workflow'],
    ['add', 'agent-workflow', '--path', 'docs'],
    ['sync', '--dry-run'],
  ])
    refused(run(moved, ...args), copy)

  expect(readdirSync(join(moved, 'docs'))).toEqual([])

  for (const name of Object.keys(before))
    expect(readFileSync(join(copy, name), 'utf8')).toBe(before[name]!)
})
