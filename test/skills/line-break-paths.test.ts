import { join } from 'node:path'
import { copyFileSync, mkdirSync } from 'node:fs'
import { expect } from 'bun:test'
import { createProject, scopeFlags } from '../../src/project/context.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test, directory } = homesSupport
const { fixture, localSkill, run } = skillsSupport

// Command substitution drops a trailing newline, so a printed command for a
// path that ends with one would name the path without it. Atlas prints no
// command for such a path. Windows does not allow the character in a name.
const reason =
  'Atlas prints no command for a path that ends in a line break. Delete it with your file manager.'

function installed() {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  return { cwd, skills: join(cwd, '.agents/skills') }
}

test('doctor prints no command for a marked copy whose name ends with a line break', () => {
  if (process.platform === 'win32') return

  const { cwd, skills } = installed()
  const copy = join(skills, 'review-check\n')
  mkdirSync(copy)

  copyFileSync(
    join(skills, 'review-check/.atlas-skill.json'),
    join(copy, '.atlas-skill.json'),
  )

  const doctor = run(cwd, 'doctor').stdout

  expect(doctor).toContain(
    `Atlas did not delete it because it cannot show that it created it on this machine.\n${reason}`,
  )

  expect(doctor).not.toContain('rm -r')
})

test('doctor prints no command for a staging folder whose name ends with a line break', () => {
  if (process.platform === 'win32') return

  const { cwd, skills } = installed()
  mkdirSync(join(skills, '.atlas-staging-notes\n'))

  const doctor = run(cwd, 'doctor').stdout

  expect(doctor).toContain(
    `Skill staging directory is left from an interrupted run. Confirm no Atlas process is running.\n${reason}`,
  )

  expect(doctor).not.toContain('rm -r')
})

// A hint that names the home with --home names one that ends with a line
// break by no flag at all.
test('the --home hint names no home that ends with a line break', () => {
  if (process.platform === 'win32') return

  const home = join(directory('atlas-home-'), 'home\n')
  mkdirSync(home)
  const plain = join(directory('atlas-home-'), 'home')
  mkdirSync(plain)

  expect(scopeFlags(createProject(home, 'user', home))).toBeUndefined()

  expect(scopeFlags(createProject(plain, 'user', plain))).toBe(
    ` --scope user --home ${plain}`,
  )

  expect(scopeFlags(createProject(plain, 'project'))).toBe('')
})
