import { join } from 'node:path'
import {
  mkdirSync,
  readdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  homesSupport,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

const why =
  'Recovery moves files only through the path the install recorded, so every rerun stops here while the link stays.'

const unnamedWhy =
  'Recovery moves files only through the path the install recorded, so every rerun stops here until that path is back as it was.'

// Sync stops on the link at every run, and doctor prints the same message
// on the journal's line.
function expectStop(cwd: string, scope: string[], message: string) {
  for (const attempt of [
    run(cwd, 'sync', ...scope),
    run(cwd, 'sync', ...scope),
  ]) {
    expect(attempt.code).toBe(1)
    expect(attempt.stderr).toContain(message)
    expect(attempt.stderr).not.toContain('Rerun the command')
  }

  const doctor = run(cwd, 'doctor', ...scope)
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `Recorded skill install stops atlas sync. ${message}`,
  )
}

// After the step the message names, recovery runs and sync succeeds.
function expectRecovered(cwd: string, scope: string[], state = cwd) {
  const sync = run(cwd, 'sync', ...scope)
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(readdirSync(join(state, '.atlas/skill-transactions'))).toEqual([])
}

function project(installed: boolean) {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  if (installed) {
    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')
  }

  return cwd
}

function interruptInstall(cwd: string, args: string) {
  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, ${args})`,
  )
}

test('sync names a host folder that became a link and recovers once the folder is back', () => {
  const cwd = project(true)

  interruptInstall(
    cwd,
    'undefined, { afterStagedFile: () => process.exit(75) }',
  )

  const base = join(cwd, '.agents/skills')
  const moved = join(cwd, 'moved-skills')
  renameSync(base, moved)
  symlinkSync(moved, base, 'dir')

  expectStop(
    cwd,
    [],
    `Skill destination "${shownPath(join(base, 'review-check'))}" of an interrupted install leads through the link ${shownPath(base)}. ${why} Replace the link with the original folder. Then run atlas sync.`,
  )

  renameSync(base, join(cwd, 'link-aside'))
  renameSync(moved, base)
  expectRecovered(cwd, [])
})

// A fresh install stopped before it published, so no folder ever stood at
// the copy's path. Moving the link aside lets recovery discard the staged
// files.
test('sync says to move aside a link at the copy path of a fresh install', () => {
  const cwd = project(false)

  interruptInstall(
    cwd,
    'undefined, { afterStagedFile: () => process.exit(75) }',
  )

  const copy = join(cwd, '.agents/skills/review-check')
  mkdirSync(join(cwd, 'mine'))
  symlinkSync(join(cwd, 'mine'), copy, 'dir')

  expectStop(
    cwd,
    [],
    `Skill destination "${shownPath(copy)}" of an interrupted install is now a link. ${why} Move the link aside. Then run atlas sync.`,
  )

  renameSync(copy, join(cwd, 'link-aside'))
  expectRecovered(cwd, [])
})

// An update stopped after it moved the old copy into its staging folder.
// Recovery puts that copy back at an empty path, so the link must go.
test('sync says to move aside a link at the copy path of an update that moved the old copy', () => {
  const cwd = project(true)

  interruptInstall(
    cwd,
    'undefined, { exchange: () => false, rename: (from, to) => { require("node:fs").renameSync(from, to); process.exit(75) } }',
  )

  const copy = join(cwd, '.agents/skills/review-check')
  mkdirSync(join(cwd, 'mine'))
  symlinkSync(join(cwd, 'mine'), copy, 'dir')

  expectStop(
    cwd,
    [],
    `Skill destination "${shownPath(copy)}" of an interrupted install is now a link. ${why} Move the link aside. Then run atlas sync.`,
  )

  renameSync(copy, join(cwd, 'link-aside'))
  expectRecovered(cwd, [])
})

// An update stopped before it moved the old copy, and the user moved the
// copy away and linked it back. Recovery needs that folder at the path.
test('sync says to put back the copy that a link replaced during an update', () => {
  const cwd = project(true)
  interruptInstall(cwd, '() => process.exit(75)')
  const copy = join(cwd, '.agents/skills/review-check')
  const moved = join(cwd, 'moved-copy')
  renameSync(copy, moved)
  symlinkSync(moved, copy, 'dir')

  expectStop(
    cwd,
    [],
    `Skill destination "${shownPath(copy)}" of an interrupted install is now a link. ${why} Replace the link with the original folder. Then run atlas sync.`,
  )

  renameSync(copy, join(cwd, 'link-aside'))
  renameSync(moved, copy)
  expectRecovered(cwd, [])
})

// A personal install for Claude through ~/.claude/skills linked to
// ~/.agents/skills, which is the user's own valid link, interrupted while
// it updated the copy.
function personal() {
  return personalInstall((home) => {
    const agents = join(home, '.agents/skills')
    const claude = join(home, '.claude/skills')
    mkdirSync(agents, { recursive: true })
    mkdirSync(join(home, '.claude'), { recursive: true })
    symlinkSync(agents, claude, 'dir')

    return { agents, claude }
  })
}

function personalInstall<Links>(link: (home: string) => Links) {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  const source = localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)
  const links = link(home)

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

  return { cwd, home, scope, ...links }
}

// The user replaced ~/.agents/skills with a link. The valid link at
// ~/.claude/skills did not break the route, so the message names the other.
test('sync names the link that breaks the route, not a valid personal link', () => {
  const { cwd, home, scope, agents, claude } = personal()
  const moved = join(home, 'moved-skills')
  renameSync(agents, moved)
  symlinkSync(moved, agents, 'dir')

  expectStop(
    cwd,
    scope,
    `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install leads through the link ${shownPath(agents)}. ${why} Replace the link with the original folder. Then run atlas sync --scope user --home ${shellArgument(home)}.`,
  )

  renameSync(agents, join(home, 'link-aside'))
  renameSync(moved, agents)
  expectRecovered(cwd, scope, home)
})

// The user pointed ~/.claude/skills at another folder.
test('sync says to point a personal link back at the recorded folder', () => {
  const { cwd, home, scope, agents, claude } = personal()
  const other = join(home, 'other')
  mkdirSync(other)
  renameSync(claude, join(home, 'link-aside'))
  symlinkSync(other, claude, 'dir')

  expectStop(
    cwd,
    scope,
    `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install leads through the link ${shownPath(claude)}. That link no longer leads to ${shownPath(agents)}. ${why} Make the link lead to ${shownPath(agents)} again. Then run atlas sync --scope user --home ${shellArgument(home)}.`,
  )

  renameSync(claude, join(home, 'other-link'))
  symlinkSync(agents, claude, 'dir')
  expectRecovered(cwd, scope, home)
})

// The step that reruns sync for the personal profile at home.
function userSync(home: string) {
  return `Then run atlas sync --scope user --home ${shellArgument(home)}.`
}

function retargeted(copy: string, link: string, target: string) {
  return `Skill destination "${shownPath(copy)}" of an interrupted install leads through the link ${shownPath(link)}. That link no longer leads to ${shownPath(target)}. ${why} Make the link lead to ${shownPath(target)} again.`
}

// The message for a link above the host skill folder. It names no link,
// because the journal cannot show which link along the path changed.
function unproven(copy: string) {
  return `Skill destination "${shownPath(copy)}" of an interrupted install no longer leads to the folder that the install recorded. A link or folder along that path changed after the install started. ${unnamedWhy} Put each link and folder along that path back as it was when the install started.`
}

// The user linked ~/.claude to ~/my-claude before the install and pointed
// it at another folder after the interruption. The link sits above the host
// skill folder, and the journal records only the folder that held the copy,
// so the message names neither the link nor a folder for it.
test('sync names no link above the host skill folder', () => {
  const { cwd, home, scope } = personalInstall((home) => {
    const mine = join(home, 'my-claude')
    mkdirSync(mine)
    symlinkSync(mine, join(home, '.claude'), 'dir')

    return {}
  })

  const claude = join(home, '.claude')
  const mine = join(home, 'my-claude')
  mkdirSync(join(home, 'other'))
  renameSync(claude, join(home, 'link-aside'))
  symlinkSync(join(home, 'other'), claude, 'dir')

  expectStop(
    cwd,
    scope,
    `${unproven(join(claude, 'skills/review-check'))} ${userSync(home)}`,
  )

  renameSync(claude, join(home, 'other-link'))
  symlinkSync(mine, claude, 'dir')
  expectRecovered(cwd, scope, home)
})

// The user pointed ~/.claude/skills at ~/.agents, a folder above the one
// that held the copy.
test('sync says to point a personal link back when it now leads to a folder above the recorded one', () => {
  const { cwd, home, scope, agents, claude } = personal()
  renameSync(claude, join(home, 'link-aside'))
  symlinkSync(join(home, '.agents'), claude, 'dir')

  expectStop(
    cwd,
    scope,
    `${retargeted(join(claude, 'review-check'), claude, agents)} ${userSync(home)}`,
  )

  renameSync(claude, join(home, 'ancestor-link'))
  symlinkSync(agents, claude, 'dir')
  expectRecovered(cwd, scope, home)
})

// The user pointed ~/.claude/skills at a folder that does not exist.
test('sync says to point a dangling personal link back at the recorded folder', () => {
  const { cwd, home, scope, agents, claude } = personal()
  renameSync(claude, join(home, 'link-aside'))
  symlinkSync(join(home, 'missing'), claude, 'dir')

  expectStop(
    cwd,
    scope,
    `${retargeted(join(claude, 'review-check'), claude, agents)} ${userSync(home)}`,
  )

  renameSync(claude, join(home, 'dangling-link'))
  symlinkSync(agents, claude, 'dir')
  expectRecovered(cwd, scope, home)
})
