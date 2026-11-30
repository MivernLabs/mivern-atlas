import { join } from 'node:path'
import {
  existsSync,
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

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

// Root reads every folder, so the access case needs an ordinary user.
// Windows link text can carry a \\?\ prefix, so Atlas reads no link text
// there and names no such link.
const unreadable = process.getuid?.() === 0 || process.platform === 'win32'

const why =
  'Recovery moves files only through the path the install recorded, so every rerun stops here while the link stays.'

const unnamedWhy =
  'Recovery moves files only through the path the install recorded, so every rerun stops here until that path is back as it was.'

// A personal Claude update that stopped after it staged a file, while
// ~/.claude/skills led to ~/.agents/skills, or was a plain folder.
function linkedUpdate(home: string, linked = true) {
  const cwd = fixture()
  const scope = ['--scope', 'user', '--home', home]
  const source = localSkill(cwd)
  const claude = join(home, '.claude/skills')
  const agents = join(home, '.agents/skills')
  expect(run(cwd, 'init', ...scope).code).toBe(0)
  mkdirSync(agents, { recursive: true })
  mkdirSync(join(home, '.claude'))

  if (linked) symlinkSync(agents, claude, 'dir')
  else mkdirSync(claude)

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

  return { cwd, scope, claude, agents }
}

function expectStops(cwd: string, scope: string[], message: string) {
  for (const attempt of [
    run(cwd, 'sync', ...scope),
    run(cwd, 'sync', ...scope),
  ]) {
    expect(attempt.code).toBe(1)
    expect(attempt.stderr).toContain(message)
    expect(attempt.stderr).not.toContain('changed during reconciliation')
  }

  expect(run(cwd, 'doctor', ...scope).stdout).toContain(
    `Recorded skill install stops atlas sync. ${message}`,
  )
}

function expectRecovered(cwd: string, scope: string[], home: string) {
  const sync = run(cwd, 'sync', ...scope)
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(readdirSync(join(home, '.atlas/skill-transactions'))).toEqual([])
}

// The user pointed ~/.claude/skills at ~/locked, which Atlas may not search.
// The walk along the host path stops at the copy's path inside that folder,
// and macOS realpath fails on the link too. The link's own text names
// ~/locked, a real folder, which shows that the link changed.
test.skipIf(unreadable)(
  'sync names a host skill folder link to a folder Atlas may not search',
  () => {
    const home = homeFixture()
    const { cwd, scope, claude, agents } = linkedUpdate(home)
    const locked = join(home, 'locked')
    mkdirSync(locked)
    renameSync(claude, join(home, 'link-aside'))
    symlinkSync(locked, claude, 'dir')

    const message = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install leads through the link ${shownPath(claude)}. That link no longer leads to ${shownPath(agents)}. ${why} Make the link lead to ${shownPath(agents)} again. Then run atlas sync --scope user --home ${shownPath(home)}.`

    withoutAccess(locked, () => expectStops(cwd, scope, message))

    renameSync(claude, join(home, 'locked-link'))
    symlinkSync(agents, claude, 'dir')
    expectRecovered(cwd, scope, home)
  },
)

// The user moved the ~/.claude/skills link aside and made a plain folder in
// its place, or left nothing there. No link along the host path remains to
// name, but the journal shows that the host skill folder led to
// ~/.agents/skills, and now it leads elsewhere.
test.each(['folder', 'nothing'] as const)(
  'sync names a host skill folder link replaced by %s',
  (kind) => {
    const home = homeFixture()
    const { cwd, scope, claude, agents } = linkedUpdate(home)
    renameSync(claude, join(home, 'link-aside'))

    if (kind === 'folder') {
      mkdirSync(claude)
      writeFileSync(join(claude, 'notes.md'), 'Mine.\n')
    }

    const message = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install leads through the host skill folder ${shownPath(claude)}. That folder no longer leads to ${shownPath(agents)}. ${unnamedWhy} Move any folder at ${shownPath(claude)} aside and put a link to ${shownPath(agents)} in its place. Then run atlas sync --scope user --home ${shownPath(home)}.`

    expectStops(cwd, scope, message)

    if (kind === 'folder') renameSync(claude, join(home, 'folder-aside'))

    symlinkSync(agents, claude, 'dir')
    expectRecovered(cwd, scope, home)
  },
)

// Whether this disk finds a file under a name in another case.
function caseInsensitiveDisk() {
  const folder = fixture()
  writeFileSync(join(folder, 'probe'), '')

  return existsSync(join(folder, 'PROBE'))
}

// ~/.claude/skills is a plain folder, and the user renamed it to Skills. Its
// physical path no longer matches the recorded one, but on a disk that
// folds case it is the same folder, so Atlas does not say that it changed.
// Windows keeps the spelling it is given, so a case-only rename keeps the
// route.
test.skipIf(!caseInsensitiveDisk() || process.platform === 'win32')(
  'sync does not name a host skill folder renamed only in case',
  () => {
    const home = homeFixture()
    const { cwd, scope, claude } = linkedUpdate(home, false)
    const renamed = join(home, '.claude/Skills')
    renameSync(claude, renamed)

    for (const command of ['sync', 'doctor']) {
      const result = run(cwd, command, ...scope)

      expect(result.stdout + result.stderr).not.toContain(
        'That folder no longer leads',
      )
    }

    renameSync(renamed, claude)
    expectRecovered(cwd, scope, home)
  },
)
