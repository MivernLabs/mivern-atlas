import { join } from 'node:path'
import {
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

// A project Codex update that stopped after it moved the copy into its
// staging folder's previous folder. The user then moved the staging folder
// into .claude/skills and linked its old path to it, which stops sync. The
// journal holds the copy, so doctor reports the journal's stop and does not
// tell the user to run sync for the missing copy.
test('doctor does not report a copy missing while a stopping journal holds it', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, {
      exchange: () => false,
      rename(from, to) {
        require("node:fs").renameSync(from, to);
        if (require("node:path").basename(to) === "previous") process.exit(75);
      },
    })`,
  )

  const base = join(cwd, '.agents/skills')

  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()
  const staging = join(base, stage!)
  const moved = join(cwd, '.claude/skills', stage!)
  mkdirSync(join(cwd, '.claude/skills'), { recursive: true })
  renameSync(staging, moved)
  symlinkSync(moved, staging, 'dir')

  expect(run(cwd, 'sync').code).toBe(1)

  const doctor = run(cwd, 'doctor')
  expect(doctor.stdout).toContain('Recorded skill install stops atlas sync.')

  expect(doctor.stdout).not.toContain(
    'is missing from its recorded install path',
  )

  expect(doctor.code).toBe(1)

  rmSync(staging)
  renameSync(moved, staging)
  const recovered = run(cwd, 'sync')
  expect(recovered.stderr).toBe('')
  expect(recovered.code).toBe(0)
})

// ~/.claude/skills led to ~/.agents/skills when a personal Claude update
// stopped after it staged a file. The user then moved that link aside and
// made a plain ~/.claude/skills folder. The install journal's route check
// stops sync, and the skill is still selected, so doctor gives the copy in
// ~/.agents/skills no leftover line.
test('doctor gives no leftover line for a copy whose stopping install journal covers it', () => {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  const source = localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)
  mkdirSync(join(home, '.agents/skills'), { recursive: true })
  mkdirSync(join(home, '.claude'), { recursive: true })
  symlinkSync(join(home, '.agents/skills'), join(home, '.claude/skills'), 'dir')

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude', ...scope)
      .code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", { scope: "user", home: ${JSON.stringify(home)}, hosts: ["claude"] }, undefined, { afterStagedFile: () => process.exit(75) })`,
    home,
  )

  renameSync(join(home, '.claude/skills'), join(home, 'claude-skills-link'))
  mkdirSync(join(home, '.claude/skills'))

  expect(run(cwd, 'sync', ...scope).code).toBe(1)

  const doctor = run(cwd, 'doctor', ...scope)
  expect(doctor.stdout).toContain('Recorded skill install stops atlas sync.')
  expect(doctor.stdout).not.toContain('holds an Atlas ownership file')
  expect(doctor.stdout).not.toContain('to finish its recorded removal')
  expect(doctor.code).toBe(1)
})
