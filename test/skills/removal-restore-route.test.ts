import { join } from 'node:path'
import {
  existsSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'

const { test } = homesSupport

const { fixture, localSkill, run, interrupt, selectProjectHosts } =
  skillsSupport

// A Codex removal moved its copy into staging, and the copy is the skill's
// source folder, so recovery keeps it and puts it back. The user then
// linked .agents elsewhere, so the copy's recorded route changed.
function keptCopyBehindLink() {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  const added = run(
    cwd,
    'skill',
    'add',
    './review-check',
    '--host',
    'codex',
    '--host',
    'claude',
  )

  expect(added.code).toBe(0)

  interrupt(
    cwd,
    'removeSkill(process.cwd(), "review-check", { scope: "project", hosts: ["codex"] }, { afterJournal: () => process.exit(75) })',
  )

  selectProjectHosts(cwd, ['claude'])
  const agents = join(cwd, '.agents')
  const skills = join(agents, 'skills')
  const copy = join(skills, 'review-check')

  const [staging] = readdirSync(skills).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(staging).toBeDefined()

  // The move that the removal makes after its journal.
  renameSync(copy, join(skills, staging!, 'previous'))
  rmSync(source, { recursive: true })
  symlinkSync(join(skills, staging!, 'previous'), source, 'dir')
  const moved = join(cwd, '.agents-real')
  renameSync(agents, moved)
  symlinkSync(moved, agents, 'dir')

  return { cwd, agents, moved, copy }
}

test('a removal that puts back a copy whose route changed stops doctor and sync before it writes', () => {
  const { cwd, agents, moved, copy } = keptCopyBehindLink()
  const guidance = join(cwd, 'AGENTS.md')
  rmSync(guidance)

  const message = `Skill destination "${shownPath(copy)}" of an interrupted removal leads through the link ${shownPath(agents)}. Recovery moves files only through the path the removal recorded, so every rerun stops here while the link stays. Replace the link with the original folder. Then run atlas sync.`

  // Doctor fails on the journal with sync's message, and the copy's route
  // gets no line that says sync drops its record.
  const doctor = run(cwd, 'doctor')

  expect(doctor.stdout).toContain(
    `Recorded skill removal stops atlas sync. ${message}`,
  )

  expect(doctor.stdout).not.toContain('drops the record')
  expect(doctor.code).toBe(1)

  const preview = run(cwd, 'sync', '--dry-run')
  expect(preview.stderr).toContain(message)
  expect(preview.code).toBe(1)

  // Every rerun stops the same way while the link stays.
  for (let rerun = 0; rerun < 2; rerun++) {
    const sync = run(cwd, 'sync')
    expect(sync.stderr).toContain(message)
    expect(sync.stderr).not.toContain('Atlas wrote the guidance')
    expect(sync.code).toBe(1)
    expect(existsSync(guidance)).toBe(false)
  }

  // With the original folder back, recovery puts the copy back.
  rmSync(agents)
  renameSync(moved, agents)
  const sync = run(cwd, 'sync')
  expect(sync.stderr).not.toContain(message)
  expect(sync.code).toBe(0)
  expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)
  expect(existsSync(guidance)).toBe(true)
  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
})
