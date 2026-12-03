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
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { test } = homesSupport
const { fixture, homeFixture, localSkill, run, interrupt } = skillsSupport

// Root reads every folder, so the access cases need an ordinary user.
const root = process.getuid?.() === 0

const why =
  'Recovery moves files only through the path the install recorded, so every rerun stops here while the link stays.'

// An install stopped after it recorded its staging folder and staged a
// file.
function startedInstall() {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  interrupt(
    cwd,
    'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStagedFile: () => process.exit(75) })',
  )

  const base = join(cwd, '.agents/skills')
  const moved = join(cwd, 'moved-skills')

  return { cwd, base, moved }
}

// Sync stops with the message at every run, never with a raw error, and
// doctor prints the same message on the journal's line.
function expectStop(cwd: string, message: string, doctor = true) {
  for (const attempt of [run(cwd, 'sync'), run(cwd, 'sync')]) {
    expect(attempt.code).toBe(1)
    expect(attempt.stderr).toContain(message)
    expect(attempt.stderr).not.toMatch(/E[A-Z]+:/)
  }

  if (!doctor) return

  const report = run(cwd, 'doctor')
  expect(report.code).toBe(1)
  expect(report.stderr).toBe('')
  expect(report.stdout).not.toMatch(/E[A-Z]+:/)

  expect(report.stdout).toContain(
    `Recorded skill install stops atlas sync. ${message}`,
  )
}

function expectRecovered(cwd: string) {
  const sync = run(cwd, 'sync')
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])
}

function linkMessage(base: string) {
  return `Skill destination "${shownPath(join(base, 'review-check'))}" of an interrupted install leads through the link ${shownPath(base)}. ${why} Replace the link with the original folder. Then run atlas sync.`
}

// The user moved the host skill folder and linked it back, and Atlas may
// not search the moved folder. Sync checks the route before it reads the
// staging path, so the message names the link.
test.skipIf(root)(
  'sync names a host folder link to a folder Atlas may not search',
  () => {
    const { cwd, base, moved } = startedInstall()
    renameSync(base, moved)
    symlinkSync(moved, base, 'dir')

    withoutAccess(moved, () => expectStop(cwd, linkMessage(base)))

    renameSync(base, join(cwd, 'link-aside'))
    renameSync(moved, base)
    expectRecovered(cwd)
  },
)

// A link to a regular file makes the staging path fail with ENOTDIR, and a
// link to itself makes it fail with ELOOP.
test.each(['file', 'itself'] as const)(
  'sync names a host folder link to %s',
  (kind) => {
    const { cwd, base, moved } = startedInstall()
    renameSync(base, moved)

    if (kind === 'file') {
      writeFileSync(join(cwd, 'file'), 'Not a folder.\n')
      symlinkSync(join(cwd, 'file'), base, 'dir')
    } else symlinkSync(base, base, 'dir')

    expectStop(cwd, linkMessage(base))

    renameSync(base, join(cwd, 'link-aside'))
    renameSync(moved, base)
    expectRecovered(cwd)
  },
)

// No link explains why Atlas cannot read the staging path, and the folder
// there may hold the copy from before the install, so sync stops with a
// message that names the path. Doctor cannot list that host folder either,
// so this case checks sync only.
test.skipIf(root)(
  'sync stops with a message for a staging path it cannot read',
  () => {
    const { cwd, base } = startedInstall()

    const [stage] = readdirSync(base).filter((name) =>
      name.startsWith('.atlas-staging-'),
    )

    expect(stage).toBeDefined()

    withoutAccess(base, () =>
      expectStop(
        cwd,
        `Atlas cannot read the staging folder ${shownPath(join(base, stage!))} from an interrupted install. That folder may hold the skill copy from before the install. Atlas keeps the journal and stops on every rerun. Give Atlas access to every folder along that path. Then run atlas sync.`,
        false,
      ),
    )

    expectRecovered(cwd)
  },
)

// ~/.claude/skills is the user's valid link to ~/.agents/skills, and Atlas
// may not search ~/.agents. The link still leads to the recorded folder, so
// the message never says to point it back, and names the staging path.
test.skipIf(root)(
  'sync does not blame a valid personal link to a folder it cannot search',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    localSkill(cwd)
    expect(run(cwd, 'init', ...scope).code).toBe(0)
    const agents = join(home, '.agents')
    const claude = join(home, '.claude/skills')
    mkdirSync(join(agents, 'skills'), { recursive: true })
    mkdirSync(join(home, '.claude'))
    symlinkSync(join(agents, 'skills'), claude, 'dir')

    interrupt(
      cwd,
      `installSkillLines(process.cwd(), "./review-check", { scope: "user", home: ${JSON.stringify(home)}, hosts: ["claude"] }, undefined, { afterStagedFile: () => process.exit(75) })`,
      home,
    )

    const [stage] = readdirSync(claude).filter((name) =>
      name.startsWith('.atlas-staging-'),
    )

    expect(stage).toBeDefined()

    withoutAccess(agents, () => {
      const sync = run(cwd, 'sync', ...scope)
      expect(sync.code).toBe(1)

      expect(sync.stderr).toContain(
        `Atlas cannot read the staging folder ${shownPath(join(agents, 'skills', stage!))} from an interrupted install.`,
      )

      expect(sync.stderr).not.toContain('Make the link lead')
    })

    const sync = run(cwd, 'sync', ...scope)
    expect(sync.stderr).toBe('')
    expect(sync.code).toBe(0)
  },
)
