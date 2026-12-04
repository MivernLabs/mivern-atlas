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

const controlReason =
  'Atlas prints no command for a path that holds a control character. Delete it with your file manager.'

test.each([
  ['a trailing line break and missing skill files', '\n', reason, true],
  ['a trailing line break and matching skill files', '\n', reason, false],
  ['a control character and missing skill files', '\t', controlReason, true],
] as const)(
  'doctor prints no delete command for a marked copy with %s',
  (_, suffix, manual, edited) => {
    if (process.platform === 'win32') return

    const { cwd, skills } = installed()
    const copy = join(skills, `review-check${suffix}`)
    mkdirSync(copy)

    copyFileSync(
      join(skills, 'review-check/.atlas-skill.json'),
      join(copy, '.atlas-skill.json'),
    )

    if (!edited) {
      copyFileSync(
        join(skills, 'review-check/SKILL.md'),
        join(copy, 'SKILL.md'),
      )
    }

    const doctor = run(cwd, 'doctor').stdout

    const edits = edited
      ? ' The copy has local edits. Back it up before you delete it.'
      : ''

    expect(doctor).toContain(
      `Atlas did not delete it because it cannot show that it created it on this machine.${edits}\n${manual}`,
    )

    expect(doctor).not.toMatch(/rm -r|Remove-Item/)
  },
)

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
