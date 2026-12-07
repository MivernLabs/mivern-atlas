import { join, relative } from 'node:path'
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import {
  diagnosticRow,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const {
  fixture,
  homeFixture,
  localSkill,
  run,
  interrupt,
  instructions,
  selectProjectHosts,
} = skillsSupport

const { expectNoOutput, success, successWithWarnings } = skillsSupport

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

// A removal hook that exits after the given number of deletions.
const afterDeletions = (count: number) =>
  `afterRemove: (() => { let n = 0; return () => { if (++n === ${count}) process.exit(75) } })()`

const removeCodex = (hooks: string) =>
  `removeSkill(process.cwd(), "review-check", { scope: "project", hosts: ["codex"] }, { ${hooks} })`

function staging(cwd: string) {
  return readdirSync(join(cwd, '.agents/skills')).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )
}

// A removal killed after some deletions leaves the rest of the copy in
// staging. The user then selects codex again, so a remaining host reads the
// copy's folder. Recovery deletes only its own staged files, and sync
// installs a new copy. After three deletions only the empty previous folder
// is left.
test.each([1, 3])(
  'recovery finishes a copy partly deleted after %p deletions when its host is selected again',
  (count) => {
    const cwd = fixture()
    installBoth(cwd)
    interrupt(cwd, removeCodex(afterDeletions(count)))
    const [stage] = staging(cwd)

    expect(existsSync(join(cwd, '.agents/skills', stage!, 'previous'))).toBe(
      true,
    )

    selectProjectHosts(cwd, ['claude', 'codex'])
    const folder = join(cwd, '.agents/skills/review-check')
    const sync = success(cwd, 'sync')

    expect(sync.stdout).toContain(
      `Finished interrupted removal of skill copy at ${shownPath(folder)}.`,
    )

    expect(sync.stdout).toContain(
      `install: ${relative(cwd, folder).replaceAll('\\', '/')}`,
    )

    expectNoOutput(sync, 'left the rest')
    expect(staging(cwd)).toEqual([])
    expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
    expect(readFileSync(join(folder, 'extra.md'), 'utf8')).toBe('Extra.\n')
    expect(run(cwd, 'doctor').code).toBe(0)
  },
)

// Project scope refuses a linked host folder, so the link is personal. Claude
// reads the codex folder through it after the kill. Recovery deletes the
// staged files and puts nothing where Claude reads.
test('recovery finishes a partly deleted personal copy whose folder a remaining host now reads', () => {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  localSkill(cwd)
  writeFileSync(join(cwd, 'review-check/extra.md'), 'Extra.\n')
  success(cwd, 'init', ...scope)
  success(cwd, ...add, ...scope)

  interrupt(
    cwd,
    `removeSkill(process.cwd(), "review-check", { scope: "user", home: ${JSON.stringify(home)}, hosts: ["codex"] }, { ${afterDeletions(1)} })`,
    home,
  )

  renameSync(join(home, '.claude/skills'), join(home, 'saved-claude-skills'))
  symlinkSync(join(home, '.agents/skills'), join(home, '.claude/skills'), 'dir')
  const folder = join(home, '.agents/skills/review-check')
  const sync = successWithWarnings(cwd, 'sync', ...scope)

  expect(sync.stdout).toContain(
    `Finished interrupted removal of skill copy at ${shownPath(folder)}.`,
  )

  expect(
    readdirSync(join(home, '.agents/skills')).filter((name) =>
      name.startsWith('.atlas-staging-'),
    ),
  ).toEqual([])

  expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)
})

test('recovery finishes a partly deleted copy that no remaining host reads', () => {
  const cwd = fixture()
  installBoth(cwd)
  interrupt(cwd, removeCodex('afterRemove: () => process.exit(75)'))
  expect(success(cwd, 'sync').stdout).toContain('Finished interrupted removal')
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
    { env: childEnvironment({}), cwd },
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

  const removed = successWithWarnings(
    cwd,
    'skill',
    'remove',
    'review-check',
    '--host',
    'codex',
    ...scope,
  )

  expect(removed.stderr).toContain('because other selected hosts read it.')

  expect(
    readFileSync(join(home, '.claude/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)
})

// OpenCode reads .claude/skills until sync moves its copy to .agents/skills.
// This machine's install record shows that Atlas created the copy, so
// doctor says sync handles it and prints no delete command.
test('doctor leaves a recorded copy that sync moves to sync', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')

  success(
    cwd,
    ...['skill', 'add', './review-check', '--host', 'claude'],
    ...['--host', 'opencode'],
  )

  successWithWarnings(
    cwd,
    'skill',
    'remove',
    'review-check',
    '--host',
    'claude',
  )

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '.claude/skills/review-check/.atlas-skill.json',
      'Skill copy "review-check" is in a folder the skill is no longer selected for. This machine\'s install record shows that Atlas created it. atlas sync moves or removes it. atlas sync changes no skill while a selected skill fails to load or to plan its install.\n',
    ),
  )

  expect(doctor.stdout).not.toContain('To delete it')
  success(cwd, 'sync')
  expect(run(cwd, 'doctor').stdout).not.toContain('Skill copy "review-check"')
})
