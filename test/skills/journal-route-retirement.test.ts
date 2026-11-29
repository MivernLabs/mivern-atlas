import { join } from 'node:path'
import { renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run, interrupt, instructions } = skillsSupport

// An update stopped after it staged a file, and the user replaced the host
// skill folder with a link. The skill is still selected. The journal's
// route check stops sync, and doctor reports that on the journal's line, so
// the recorded copy gets no retirement warning and no second failure.
test('doctor gives no retirement warning for a route that a stopping journal covers', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  interrupt(
    cwd,
    'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStagedFile: () => process.exit(75) })',
  )

  const base = join(cwd, '.agents/skills')
  const moved = join(cwd, 'moved-skills')
  renameSync(base, moved)
  symlinkSync(moved, base, 'dir')

  const doctor = run(cwd, 'doctor')

  expect(doctor.stdout).toContain(
    `Recorded skill install stops atlas sync. Skill destination "${shownPath(join(base, 'review-check'))}" of an interrupted install leads through the link ${shownPath(base)}.`,
  )

  expect(doctor.stdout).not.toContain('no longer selected')
  expect(doctor.stdout).not.toContain('uses symlink')
  expect(doctor.code).toBe(0)
})
