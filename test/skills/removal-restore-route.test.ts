import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

const why =
  'Recovery moves files only through the path the removal recorded, so every rerun stops here while the link stays.'

// A removal of the copy at skills/review-check for host stopped after its
// journal, and the skill then stayed selected only for kept. The test moves
// the copy into staging as the removal would next, and links the skill's
// source folder to it, so recovery keeps the copy and puts it back.
function keptCopy(options: {
  cwd: string
  skills: string
  host: string
  kept: string
  scope: string[]
  removal: string
  manifest: string
}) {
  const { cwd, skills, host, kept, scope, removal, manifest } = options
  const source = localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  const added = run(
    cwd,
    'skill',
    'add',
    './review-check',
    '--host',
    host,
    '--host',
    kept,
    ...scope,
  )

  expect(added.code).toBe(0)

  interrupt(
    cwd,
    `removeSkill(process.cwd(), "review-check", ${removal}, { afterJournal: () => process.exit(75) })`,
    scope.at(-1) ?? cwd,
  )

  const selections = JSON.parse(readFileSync(manifest, 'utf8'))
  selections.skills['review-check'].hosts = [kept]
  writeFileSync(manifest, JSON.stringify(selections))

  const [staging] = readdirSync(skills).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(staging).toBeDefined()
  const previous = join(skills, staging!, 'previous')
  renameSync(join(skills, 'review-check'), previous)
  rmSync(source, { recursive: true })
  symlinkSync(previous, source, 'dir')
}

// A Codex removal in a project, kept for Claude.
function projectCopy() {
  const cwd = fixture()
  const agents = join(cwd, '.agents')
  const copy = join(agents, 'skills/review-check')

  keptCopy({
    cwd,
    skills: join(agents, 'skills'),
    host: 'codex',
    kept: 'claude',
    scope: [],
    removal: '{ scope: "project", hosts: ["codex"] }',
    manifest: join(cwd, 'atlas.skills.json'),
  })

  return { cwd, agents, copy }
}

// Doctor fails on the journal with sync's message, and the copy's route
// gets no line that says sync drops its record. The dry run and every sync
// stop with that message before they write anything.
function expectStops(cwd: string, scope: string[], message: string) {
  const doctor = run(cwd, 'doctor', ...scope)

  expect(doctor.stdout).toContain(
    `Recorded skill removal stops atlas sync. ${message}`,
  )

  expect(doctor.stdout).not.toContain('drops the record')
  expect(doctor.code).toBe(1)

  const preview = run(cwd, 'sync', '--dry-run', ...scope)
  expect(preview.stderr).toContain(message)
  expect(preview.code).toBe(1)

  for (let rerun = 0; rerun < 2; rerun++) {
    const sync = run(cwd, 'sync', ...scope)
    expect(sync.stderr).toContain(message)
    expect(sync.stderr).not.toContain('Atlas wrote the guidance')
    expect(sync.code).toBe(1)
  }
}

// Once the path is back as it was, recovery puts the copy back.
function expectRestored(cwd: string, scope: string[], copy: string) {
  const sync = run(cwd, 'sync', ...scope)
  expect(sync.stderr).not.toContain('of an interrupted removal')
  expect(sync.code).toBe(0)
  expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)
}

test('a removal that puts back a copy behind a new host folder link stops doctor and sync before they write', () => {
  const { cwd, agents, copy } = projectCopy()
  const moved = join(cwd, '.agents-real')
  renameSync(agents, moved)
  symlinkSync(moved, agents, 'dir')
  const guidance = join(cwd, 'AGENTS.md')
  rmSync(guidance)

  expectStops(
    cwd,
    [],
    `Skill destination "${shownPath(copy)}" of an interrupted removal leads through the link ${shownPath(agents)}. ${why} Replace the link with the original folder. Then run atlas sync.`,
  )

  expect(existsSync(guidance)).toBe(false)
  rmSync(agents)
  renameSync(moved, agents)
  expectRestored(cwd, [], copy)
  expect(existsSync(guidance)).toBe(true)
  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
})

test('a removal that puts back a copy whose path is now a link says to move the link aside', () => {
  const { cwd, copy } = projectCopy()
  const elsewhere = join(cwd, 'elsewhere')
  mkdirSync(elsewhere)
  symlinkSync(elsewhere, copy, 'dir')

  expectStops(
    cwd,
    [],
    `Skill destination "${shownPath(copy)}" of an interrupted removal is now a link. ${why} Move the link aside. Then run atlas sync.`,
  )

  rmSync(copy)
  expectRestored(cwd, [], copy)
})

test('skill remove and skill add stop before they write when the copy they put back sits behind a new link', () => {
  const { cwd, agents, copy } = projectCopy()
  const moved = join(cwd, '.agents-real')
  renameSync(agents, moved)
  symlinkSync(moved, agents, 'dir')
  const manifest = join(cwd, 'atlas.skills.json')
  const selections = readFileSync(manifest)
  const removals = readdirSync(join(cwd, '.atlas/skill-removals'))

  // Recovery plans every record, whatever skill the command loads.
  const other = join(cwd, 'other-check')
  mkdirSync(other)

  writeFileSync(
    join(other, 'SKILL.md'),
    instructions.replace('name: review-check', 'name: other-check'),
  )

  const stop = `Skill destination "${shownPath(copy)}" of an interrupted removal leads through the link ${shownPath(agents)}.`

  for (const command of [
    ['skill', 'remove', 'review-check'],
    ['skill', 'add', './other-check', '--host', 'claude'],
  ]) {
    const result = run(cwd, ...command)
    expect(result.stderr).toContain(stop)
    expect(result.code).toBe(1)
    expect(readFileSync(manifest)).toEqual(selections)
    expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual(removals)
  }

  expect(existsSync(join(cwd, '.claude/skills/other-check'))).toBe(false)
})

// ~/.claude/skills linked to ~/.agents/skills when the Claude removal
// started, and the user replaced that link with a plain folder. No link
// along the path explains the change, so Atlas names none.
test('a personal removal whose host folder link became a folder asks for the path back', () => {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  const agents = join(home, '.agents/skills')
  const claude = join(home, '.claude/skills')
  mkdirSync(agents, { recursive: true })
  mkdirSync(join(home, '.claude'))
  symlinkSync(agents, claude, 'dir')

  keptCopy({
    cwd,
    skills: agents,
    host: 'claude',
    kept: 'antigravity',
    scope,
    removal: `{ scope: "user", home: ${JSON.stringify(home)}, hosts: ["claude"] }`,
    manifest: join(home, '.atlas/atlas.skills.json'),
  })

  rmSync(claude)
  mkdirSync(claude)

  expectStops(
    cwd,
    scope,
    `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted removal no longer leads to the folder the removal recorded. A link or folder along that path changed after the removal started. Recovery moves files only through the path the removal recorded, so every rerun stops here until that path is back as it was. Put each link and folder along that path back as it was when the removal started. Then run atlas sync --scope user.`,
  )

  rmSync(claude, { recursive: true })
  symlinkSync(agents, claude, 'dir')
  expectRestored(cwd, scope, join(agents, 'review-check'))
})
