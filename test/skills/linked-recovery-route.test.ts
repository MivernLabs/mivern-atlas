import { join } from 'node:path'
import { readdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run, interrupt, instructions } = skillsSupport

// An update stopped after its journal recorded the staging folder, and the
// user then replaced the host skill folder with a link. Recovery moves files
// only through the recorded path, so sync stops. The link stays, so the
// message names it and the step that lets recovery run instead of a rerun.
test('sync names the link when an install journal route leads through a linked host folder', () => {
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

  const expected = `Skill destination "${shownPath(join(base, 'review-check'))}" of an interrupted install leads through the link ${shownPath(base)}.`

  for (const attempt of [run(cwd, 'sync'), run(cwd, 'sync')]) {
    expect(attempt.code).toBe(1)
    expect(attempt.stderr).toContain(expected)
    expect(attempt.stderr).not.toContain('Rerun the command')
  }

  // Putting the folder back lets recovery run.
  renameSync(base, join(cwd, 'link-aside'))
  renameSync(moved, base)
  const sync = run(cwd, 'sync')
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])
})
