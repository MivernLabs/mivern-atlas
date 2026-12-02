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

const { fixture, homeFixture, localSkill, run, interrupt, interruptRemoval } =
  skillsSupport

// A project removal of a Codex copy stopped after it wrote its journal. The
// user then moved .agents/skills aside, so the staging path the journal
// recorded no longer leads to the staging folder.
function interruptedRemoval() {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  interruptRemoval(cwd, 'afterJournal')

  return movedAside(cwd, join(cwd, '.agents/skills'))
}

// A personal removal of a Claude copy stopped after it wrote its journal,
// while ~/.claude/skills linked to ~/shared. The removal stopped before it
// saved the skill state, so the skill is still selected. The user then
// moved ~/shared aside.
function sharedRemoval() {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)
  const shared = join(home, 'shared')
  mkdirSync(shared)
  mkdirSync(join(home, '.claude'))
  symlinkSync(shared, join(home, '.claude/skills'), 'dir')

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude', ...scope)
      .code,
  ).toBe(0)

  interrupt(
    cwd,
    `removeSkill(process.cwd(), "review-check", { scope: "user", home: ${JSON.stringify(home)} }, { afterJournal: () => process.exit(75) })`,
    home,
  )

  return { home, scope, ...movedAside(cwd, shared) }
}

function movedAside(cwd: string, base: string) {
  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()

  const aside = `${base}-aside`
  renameSync(base, aside)

  return { cwd, base, aside, staging: join(base, stage!) }
}

function stagingMessage(staging: string, link: string) {
  return `Skill staging folder ${shownPath(staging)} of an interrupted removal leads through the link ${shownPath(link)}. Atlas cannot follow that link. Recovery reads that folder only through the path the removal recorded, so every rerun stops here while the link stays. Replace the link with the original folder. Then run atlas sync.`
}

function expectStops(cwd: string, message: string) {
  for (const attempt of [run(cwd, 'sync'), run(cwd, 'sync')]) {
    expect(attempt.code).toBe(1)
    expect(attempt.stderr).toContain(message)
    expect(attempt.stderr).not.toContain('ENOTDIR')
    expect(attempt.stderr).not.toContain('ELOOP')
  }

  expectOneDoctorStop(run(cwd, 'doctor'), message)
}

// The removal record's line reports the stop. Doctor gives the copy along
// the same staging path no second failing line. A personal profile's
// guidance is stale while sync stops, which fails a guidance line.
function expectOneDoctorStop(doctor: ReturnType<typeof run>, message: string) {
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `Recorded skill removal stops atlas sync. ${message}`,
  )

  expect(doctor.stdout).not.toContain('changed during reconciliation')

  const failed = doctor.stdout
    .split('\n')
    .filter((line) => /^\s*✗/.test(line))
    .filter((line) => !line.includes('Generated guidance is missing or stale'))

  expect(failed).toHaveLength(1)
}

// Atlas recorded the staging folder's physical path, so a link along it is
// a change made after the removal started, and the message names it. This
// Mac shows the error a path through a link to a file gives on macOS and
// Linux. Windows may report another error, which this case does not cover.
test.skipIf(process.platform === 'win32')(
  'sync names a link to a file in place of the host folder of a removal journal, then recovers once the folder is back',
  () => {
    const { cwd, base, aside, staging } = interruptedRemoval()
    writeFileSync(join(cwd, 'file'), 'Not a folder.\n')
    symlinkSync(join(cwd, 'file'), base, 'dir')

    expectStops(cwd, stagingMessage(staging, base))

    renameSync(base, join(cwd, 'link-aside'))
    renameSync(aside, base)

    // The skill is still selected, so the restored folder keeps its copy
    // with a warning.
    const sync = run(cwd, 'sync')
    expect(sync.stderr).not.toContain('stops here')
    expect(sync.code).toBe(0)
    expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
  },
)

// ~/.claude/skills links to ~/shared, and the user replaced ~/shared with
// a link to a file. Moving that link aside leaves ~/.claude/skills leading
// nowhere while the skill is still selected, so sync stops again and keeps
// the journal. Only the original folder lets sync run, so the message
// offers only that step.
test.skipIf(process.platform === 'win32')(
  'sync offers only the original folder for a link that replaced a folder a host skill folder links to',
  () => {
    const { cwd, home, scope, base, aside, staging } = sharedRemoval()
    writeFileSync(join(home, 'file'), 'Not a folder.\n')
    symlinkSync(join(home, 'file'), base, 'dir')

    const message = stagingMessage(staging, base).replace(
      'Then run atlas sync.',
      `Then run atlas sync --scope user --home ${shellArgument(home)}.`,
    )

    const stopped = run(cwd, 'sync', ...scope)
    expect(stopped.code).toBe(1)
    expect(stopped.stderr).toContain(message)
    expectOneDoctorStop(run(cwd, 'doctor', ...scope), message)

    const removals = join(home, '.atlas/skill-removals')
    renameSync(base, join(home, 'link-aside'))
    expect(run(cwd, 'sync', ...scope).code).toBe(1)
    expect(readdirSync(removals)).not.toEqual([])

    renameSync(aside, base)
    const sync = run(cwd, 'sync', ...scope)
    expect(sync.stderr).not.toContain('stops here')
    expect(sync.code).toBe(0)
    expect(readdirSync(removals)).toEqual([])
  },
)

// The user linked .agents to another folder whose skills entry links to a
// file. The walk stops right inside the inner link, but the journal cannot
// show whether .agents or that link changed, and a step on the inner link
// would act inside the other folder. Sync keeps the error for the path.
test.skipIf(process.platform === 'win32')(
  'sync names no link along a removal staging path that holds two links',
  () => {
    const { cwd } = interruptedRemoval()
    const agents = join(cwd, '.agents')
    const external = join(cwd, 'external')
    renameSync(agents, join(cwd, 'agents-aside'))
    mkdirSync(external)
    writeFileSync(join(cwd, 'file'), 'Not a folder.\n')
    symlinkSync(join(cwd, 'file'), join(external, 'skills'), 'dir')
    symlinkSync(external, agents, 'dir')

    for (const attempt of [run(cwd, 'sync'), run(cwd, 'sync')]) {
      expect(attempt.code).toBe(1)
      expect(attempt.stderr).toContain('ENOTDIR')
      expect(attempt.stderr).not.toContain('leads through the link')
    }

    expect(run(cwd, 'doctor').stdout).not.toContain('leads through the link')
  },
)

// A link to itself fails with ELOOP right inside it, so Atlas cannot follow
// it, and the message names it.
test.skipIf(process.platform === 'win32')(
  'sync names a link to itself in place of the host folder of a removal journal',
  () => {
    const { cwd, base, staging } = interruptedRemoval()
    symlinkSync(base, base, 'dir')

    expectStops(cwd, stagingMessage(staging, base))
  },
)

// The user linked .agents to a moved folder that holds a file named skills.
// Atlas follows that link, so the link explains nothing, and sync keeps the
// error for the file in place of a folder.
test.skipIf(process.platform === 'win32')(
  'sync keeps the error for a file below a link Atlas can follow along a removal staging path',
  () => {
    const { cwd } = interruptedRemoval()
    const agents = join(cwd, '.agents')
    const moved = join(cwd, 'moved-agents')
    renameSync(agents, moved)
    mkdirSync(join(moved, 'old'))
    renameSync(join(moved, 'skills-aside'), join(moved, 'old/skills'))
    writeFileSync(join(moved, 'skills'), 'Not a folder.\n')
    symlinkSync(moved, agents, 'dir')

    for (const attempt of [run(cwd, 'sync'), run(cwd, 'sync')]) {
      expect(attempt.code).toBe(1)
      expect(attempt.stderr).toContain('ENOTDIR')
      expect(attempt.stderr).not.toContain('leads through the link')
    }
  },
)
