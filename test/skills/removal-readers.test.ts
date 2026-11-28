import { join } from 'node:path'
import {
  existsSync,
  readdirSync,
  readFileSync,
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

function success(cwd: string, ...args: string[]) {
  const result = run(cwd, ...args)
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)

  return result.stdout
}

function installBoth(cwd: string) {
  localSkill(cwd)
  writeFileSync(join(cwd, 'review-check/extra.md'), 'Extra.\n')
  success(cwd, 'init')
  success(cwd, ...add)
}

const add = [
  'skill',
  'add',
  './review-check',
  '--host',
  'codex',
  '--host',
  'claude',
]

const removeCodex = (hooks: string) =>
  `removeSkill(process.cwd(), "review-check", { scope: "project", hosts: ["codex"] }, { ${hooks} })`

// Makes Claude read the codex folder, as a user who links the two does.
function linkClaude(cwd: string) {
  renameSync(join(cwd, '.claude/skills'), join(cwd, 'saved-claude-skills'))
  symlinkSync(join(cwd, '.agents/skills'), join(cwd, '.claude/skills'), 'dir')
}

function staging(cwd: string) {
  return readdirSync(join(cwd, '.agents/skills')).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )
}

// A removal killed after its first deletion leaves the rest of the copy in
// staging. When Claude now reads the copy's folder, recovery neither deletes
// the rest nor puts the partial copy where Claude reads.
test('recovery stops when a remaining host reads the folder of a partly deleted copy', () => {
  const cwd = fixture()
  installBoth(cwd)
  interrupt(cwd, removeCodex('afterRemove: () => process.exit(75)'))
  const [stage] = staging(cwd)
  const left = readdirSync(join(cwd, '.agents/skills', stage!, 'previous'))
  expect(left.length).toBeGreaterThan(0)
  linkClaude(cwd)

  for (const args of [['sync'], ['skill', 'remove', 'review-check']]) {
    const result = run(cwd, ...args)
    expect(result.code).toBe(1)

    expect(result.stderr).toContain(
      `An interrupted removal deleted part of the skill copy at ${join(cwd, '.agents/skills/review-check')}, and a host that skill review-check is still selected for now reads that folder.`,
    )

    expect(
      readdirSync(join(cwd, '.agents/skills', stage!, 'previous')),
    ).toEqual(left)
  }

  // Undoing the link lets recovery finish the removal.
  rmSync(join(cwd, '.claude/skills'))
  renameSync(join(cwd, 'saved-claude-skills'), join(cwd, '.claude/skills'))
  expect(success(cwd, 'sync')).toContain('Finished interrupted removal')
  expect(staging(cwd)).toEqual([])
  expect(existsSync(join(cwd, '.agents/skills/review-check'))).toBe(false)

  expect(
    readFileSync(join(cwd, '.claude/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)
})

test('recovery finishes a partly deleted copy that no remaining host reads', () => {
  const cwd = fixture()
  installBoth(cwd)
  interrupt(cwd, removeCodex('afterRemove: () => process.exit(75)'))
  expect(success(cwd, 'sync')).toContain('Finished interrupted removal')
  expect(staging(cwd)).toEqual([])
  expect(existsSync(join(cwd, '.agents/skills/review-check'))).toBe(false)
})

// skill remove reads the folders of the remaining hosts again right before it
// deletes a copy, so it keeps a copy that Claude reads by then.
test('skill remove --host reads the remaining hosts right before it deletes a copy', () => {
  const cwd = fixture()
  installBoth(cwd)

  const removed = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `import * as skills from ${JSON.stringify(join(import.meta.dir, '../../src/skills/index.ts'))};
import { renameSync, symlinkSync } from 'node:fs';
console.log(await skills.${removeCodex(`afterWrite: () => { renameSync('.claude/skills', 'saved-claude-skills'); symlinkSync(${JSON.stringify(join(cwd, '.agents/skills'))}, '.claude/skills', 'dir') }`)})`,
    ],
    { cwd },
  )

  expect(removed.stderr.toString()).toBe('')

  expect(removed.stdout.toString()).toContain(
    'because other selected hosts read it.',
  )

  expect(
    readFileSync(join(cwd, '.claude/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)

  expect(staging(cwd)).toEqual([])
})

// Project scope refuses a linked host folder, so the link is personal.
test('skill remove --host keeps a copy that a remaining host read before the command started', () => {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  localSkill(cwd)
  success(cwd, 'init', ...scope)
  success(cwd, ...add, ...scope)
  renameSync(join(home, '.claude/skills'), join(home, 'saved-claude-skills'))
  symlinkSync(join(home, '.agents/skills'), join(home, '.claude/skills'), 'dir')

  const removed = success(
    cwd,
    'skill',
    'remove',
    'review-check',
    '--host',
    'codex',
    ...scope,
  )

  expect(removed).toContain('because other selected hosts read it.')

  expect(
    readFileSync(join(home, '.claude/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)
})
