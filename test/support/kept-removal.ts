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
import { fixture, homeFixture, interrupt, localSkill, run } from './skills.ts'

// Fixtures for a removal that recovery keeps and puts back: the copy sits in
// the removal's staging folder and is the skill's source folder.

export const why =
  'Recovery moves files only through the path the removal recorded, so every rerun stops here while the link stays.'

// A removal of the copy at skills/review-check for host stopped after its
// journal, and the skill then stayed selected only for kept. The fixture
// moves the copy into staging as the removal would next, and links the
// skill's source folder to it, so recovery keeps the copy and puts it back.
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
export function projectCopy() {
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

// A personal Claude removal kept for Antigravity.
export function personalCopy(
  home: string = homeFixture(),
  layout: 'linked' | 'plain' = 'linked',
) {
  const cwd = fixture()
  const scope = ['--scope', 'user', '--home', home]
  const agents = join(home, '.agents/skills')
  const claude = join(home, '.claude/skills')
  const skills = layout === 'linked' ? agents : claude
  mkdirSync(skills, { recursive: true })

  if (layout === 'linked') {
    mkdirSync(join(home, '.claude'))
    symlinkSync(agents, claude, 'dir')
  }

  keptCopy({
    cwd,
    skills,
    host: 'claude',
    kept: 'antigravity',
    scope,
    removal: `{ scope: "user", home: ${JSON.stringify(home)}, hosts: ["claude"] }`,
    manifest: join(home, '.atlas/atlas.skills.json'),
  })

  return { cwd, home, scope, agents, claude, skills }
}

// Doctor fails on the journal with sync's message, and the copy's route
// gets no line that says sync drops its record. The dry run and every sync
// stop with that message before they change guidance.
export function expectStops(cwd: string, scope: string[], message: string) {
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

// Once the path leads where it did, recovery puts the copy back.
export function expectRestored(cwd: string, scope: string[], copy: string) {
  const sync = run(cwd, 'sync', ...scope)
  expect(sync.stderr).not.toContain('of an interrupted removal')
  expect(sync.code).toBe(0)
  expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)
}
