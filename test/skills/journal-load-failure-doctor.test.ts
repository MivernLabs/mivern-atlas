import { join } from 'node:path'
import { readdirSync, rmSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run, interrupt, instructions } = skillsSupport

const note =
  'atlas sync changes no skill while a selected skill fails to load or to plan its install.'

// A Codex update stopped after it staged a file. The user then deleted the
// skill's source folder and Atlas's verified cache, so sync cannot load the
// skill. Sync then writes guidance, recovers no journal and exits with 1, so
// doctor must not promise that sync recovers the staging folder.
test('doctor says that sync recovers nothing while a skill fails to load', () => {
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

  rmSync(source, { recursive: true })
  rmSync(join(cwd, '.atlas/skill-cache'), { recursive: true })
  const journals = join(cwd, '.atlas/skill-transactions')
  const records = readdirSync(journals)
  expect(records).toHaveLength(1)

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain('Skill "review-check" did not sync.')
  expect(sync.stderr).toContain('Atlas changed no skill in this run.')
  expect(readdirSync(journals)).toEqual(records)

  const staging = readdirSync(join(cwd, '.agents/skills')).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(staging).toHaveLength(1)

  const doctor = run(cwd, 'doctor').stdout

  expect(doctor).toContain(
    `Skill staging directory belongs to a recorded install. atlas sync stops at atlas.skills.json first. After you fix it, atlas sync recovers it. ${note}`,
  )
})
