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
  shellArgument,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

// Root reads every folder, so the access case needs an ordinary user.
// Windows link text can carry a \\?\ prefix, so Atlas reads no link text
// there and cannot show where such a link leads.
const unreadable = process.getuid?.() === 0 || process.platform === 'win32'

const unnamedWhy =
  'Recovery moves files only through the path the install recorded, so every rerun stops here until that path is back as it was.'

// A personal Claude update that stopped after it staged a file, while
// ~/.claude/skills led to ~/.agents/skills or to target, or was a plain
// folder.
function linkedUpdate(home: string, linked = true, target = '.agents/skills') {
  const cwd = fixture()
  const scope = ['--scope', 'user', '--home', home]
  const source = localSkill(cwd)
  const claude = join(home, '.claude/skills')
  const agents = join(home, target)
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

function expectStops(
  cwd: string,
  scope: string[],
  message: string,
  doctor = true,
) {
  for (const attempt of [
    run(cwd, 'sync', ...scope),
    run(cwd, 'sync', ...scope),
  ]) {
    expect(attempt.code).toBe(1)
    expect(attempt.stderr).toContain(message)
    expect(attempt.stderr).not.toContain('changed during reconciliation')
  }

  if (!doctor) return

  const result = run(cwd, 'doctor', ...scope)
  expect(result.code).toBe(1)

  expect(result.stdout).toContain(
    `Recorded skill install stops atlas sync. ${message}`,
  )
}

function expectRecovered(cwd: string, scope: string[], home: string) {
  const sync = run(cwd, 'sync', ...scope)
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(readdirSync(join(home, '.atlas/skill-transactions'))).toEqual([])
}

// The user pointed ~/.claude/skills at a folder that Atlas may not search,
// with absolute or relative link text. The walk along the host path stops
// at the copy's path inside that folder, and macOS realpath fails on the
// link too. The link's own text names that folder, another real folder, so
// the link leads elsewhere. That folder may have been a link when the
// install started, so the message names no link. Linux realpath resolves
// the link, so doctor scans that folder and fails on it first, which is
// issue #54. Only macOS checks doctor's line until that fix lands.
const lockedTargets = [
  { text: (home: string) => join(home, 'locked'), folder: 'locked' },
  { text: () => '../locked', folder: 'locked' },
  { text: () => './locked', folder: '.claude/locked' },
]

for (const { text, folder } of lockedTargets)
  test.skipIf(unreadable)(
    `sync names no host skill folder link to another folder Atlas may not search, with link text ${text('~')}`,
    () => {
      const home = homeFixture()
      const { cwd, scope, claude, agents } = linkedUpdate(home)
      const locked = join(home, folder)
      mkdirSync(locked)
      renameSync(claude, join(home, 'link-aside'))
      symlinkSync(text(home), claude, 'dir')

      const message = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install no longer leads to the folder that the install recorded. A link or folder along that path changed after the install started. ${unnamedWhy} Put each link and folder along that path back as it was when the install started. Then run atlas sync --scope user --home ${shellArgument(home)}.`

      withoutAccess(locked, () =>
        expectStops(cwd, scope, message, process.platform === 'darwin'),
      )

      renameSync(claude, join(home, 'locked-link'))
      symlinkSync(agents, claude, 'dir')
      expectRecovered(cwd, scope, home)
    },
  )

// The user moved the ~/.claude/skills link aside and made a plain folder in
// its place, or left nothing there. No link along the host path remains to
// name. The journal records only the physical destination, so it cannot show
// whether ~/.claude/skills or ~/.claude led there, and the message names no
// link or folder.
test.each(['folder', 'nothing'] as const)(
  'sync names no folder when a host skill folder link was replaced by %s',
  (kind) => {
    const home = homeFixture()
    const { cwd, scope, claude, agents } = linkedUpdate(home)
    renameSync(claude, join(home, 'link-aside'))

    if (kind === 'folder') {
      mkdirSync(claude)
      writeFileSync(join(claude, 'notes.md'), 'Mine.\n')
    }

    const message = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install no longer leads to the folder that the install recorded. A link or folder along that path changed after the install started. ${unnamedWhy} Put each link and folder along that path back as it was when the install started. Then run atlas sync --scope user --home ${shellArgument(home)}.`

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
        'changed after the install started',
      )
    }

    renameSync(renamed, claude)
    expectRecovered(cwd, scope, home)
  },
)

// Whether this disk finds a file under a name in another Unicode form.
function formInsensitiveDisk() {
  const folder = fixture()
  writeFileSync(join(folder, 'caf\u00e9'), '')

  return existsSync(join(folder, 'cafe\u0301'))
}

const spellings = [
  { kind: 'case', skip: !caseInsensitiveDisk() },
  { kind: 'Unicode form', skip: !formInsensitiveDisk() },
] as const

// The user pointed ~/.claude/skills at the recorded folder again with text
// that spells its name another way, while Atlas may not search it. The text
// names the recorded folder, so Atlas does not blame the link, and sync
// reports that it cannot read the staging folder. Access alone lets it run.
for (const { kind, skip } of spellings)
  test.skipIf(unreadable || skip)(
    `sync does not blame a host skill folder link that spells the recorded folder in another ${kind}`,
    () => {
      const home = homeFixture()
      const name = 'caf\u00e9-skills'
      const { cwd, scope, claude, agents } = linkedUpdate(home, true, name)

      const text =
        kind === 'case'
          ? join(home, name.toUpperCase())
          : join(home, name.normalize('NFD'))

      renameSync(claude, join(home, 'link-aside'))
      symlinkSync(text, claude, 'dir')

      withoutAccess(agents, () => {
        const sync = run(cwd, 'sync', ...scope)
        expect(sync.code).toBe(1)
        expect(sync.stderr).toContain('Atlas cannot read the staging folder')
        expect(sync.stderr).not.toContain('That link no longer leads')
      })

      expectRecovered(cwd, scope, home)
    },
  )
