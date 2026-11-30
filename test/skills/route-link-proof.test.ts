import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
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

// Root reads every folder, so the access cases need an ordinary user.
// Windows link text can carry a \\?\ prefix, so Atlas reads no link text
// there.
const unreadable = process.getuid?.() === 0 || process.platform === 'win32'

// A personal Claude update that stopped after it staged a file. layout
// builds the user's host folders before the install.
function personalUpdate(layout: (home: string) => void) {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  const source = localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)
  layout(home)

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

  return { cwd, home, scope }
}

// The message that names no link or folder for the route.
function unnamed(home: string, requested: string) {
  return `Skill destination "${shownPath(requested)}" of an interrupted install no longer leads to the folder that the install recorded. A link or folder along that path changed after the install started. Recovery moves files only through the path the install recorded, so every rerun stops here until that path is back as it was. Put each link and folder along that path back as it was when the install started. Then run atlas sync --scope user --home ${shellArgument(home)}.`
}

function expectStops(cwd: string, scope: string[], message: string) {
  for (const attempt of [
    run(cwd, 'sync', ...scope),
    run(cwd, 'sync', ...scope),
  ]) {
    expect(attempt.code).toBe(1)
    expect(attempt.stderr).toContain(message)
    expect(attempt.stderr).not.toContain('leads through the link')
  }
}

function expectRecovered(cwd: string, scope: string[], home: string) {
  const sync = run(cwd, 'sync', ...scope)
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(readdirSync(join(home, '.atlas/skill-transactions'))).toEqual([])
}

// ~/.claude/skills led to ~/.agents/skills. The user then linked ~/.claude
// to ~/other-claude, whose skills entry links to ~/elsewhere. The host
// skill folder link leads elsewhere, but ~/.claude lies above it, and a
// step on ~/.claude/skills would act inside ~/other-claude. The message
// names no link. With a folder Atlas may not search, macOS reads the link
// text, which names ~/elsewhere.
for (const locked of [false, true])
  test.skipIf(locked && unreadable)(
    `sync names no host skill folder link below another link${locked ? ' to a folder Atlas may not search' : ''}`,
    () => {
      const { cwd, home, scope } = personalUpdate((home) => {
        mkdirSync(join(home, '.agents/skills'), { recursive: true })
        mkdirSync(join(home, '.claude'))
        const skills = join(home, '.claude/skills')
        symlinkSync(join(home, '.agents/skills'), skills, 'dir')
      })

      const claude = join(home, '.claude')
      const other = join(home, 'other-claude')
      const elsewhere = join(home, 'elsewhere')
      renameSync(claude, join(home, 'claude-aside'))
      mkdirSync(other)
      mkdirSync(elsewhere)
      symlinkSync(elsewhere, join(other, 'skills'), 'dir')
      symlinkSync(other, claude, 'dir')
      const message = unnamed(home, join(claude, 'skills/review-check'))

      if (locked)
        withoutAccess(elsewhere, () => expectStops(cwd, scope, message))
      else expectStops(cwd, scope, message)

      rmSync(claude)
      renameSync(join(home, 'claude-aside'), claude)
      expectRecovered(cwd, scope, home)
    },
  )

// ~/.claude/skills links to ~/current/skills, and ~/current led to ~/v1.
// The user then pointed ~/current at ~/v2. The text of ~/.claude/skills
// did not change, so a step that names it would point the wrong link back.
// The message names no link. With a folder Atlas may not search, macOS
// reads the link text and finds ~/current among its folders.
for (const locked of [false, true])
  test.skipIf(locked && unreadable)(
    `sync names no host skill folder link whose text leads through a changed link${locked ? ' to a folder Atlas may not search' : ''}`,
    () => {
      const { cwd, home, scope } = personalUpdate((home) => {
        mkdirSync(join(home, 'v1/skills'), { recursive: true })
        mkdirSync(join(home, '.claude'))
        symlinkSync(join(home, 'v1'), join(home, 'current'), 'dir')
        const skills = join(home, '.claude/skills')
        symlinkSync(join(home, 'current/skills'), skills, 'dir')
      })

      const current = join(home, 'current')
      const v2 = join(home, 'v2/skills')
      mkdirSync(v2, { recursive: true })
      rmSync(current)
      symlinkSync(join(home, 'v2'), current, 'dir')
      const message = unnamed(home, join(home, '.claude/skills/review-check'))

      if (locked) withoutAccess(v2, () => expectStops(cwd, scope, message))
      else expectStops(cwd, scope, message)

      rmSync(current)
      symlinkSync(join(home, 'v1'), current, 'dir')
      expectRecovered(cwd, scope, home)
    },
  )

// ~/.claude/skills links to ~/shared, and ~/shared led to ~/v1/skills. The
// user then pointed ~/shared at ~/v2/skills. The entry that the text of
// ~/.claude/skills names is the link that changed, so the message names no
// link.
test('sync names no host skill folder link whose text names a changed link', () => {
  const { cwd, home, scope } = personalUpdate((home) => {
    mkdirSync(join(home, 'v1/skills'), { recursive: true })
    mkdirSync(join(home, '.claude'))
    symlinkSync(join(home, 'v1/skills'), join(home, 'shared'), 'dir')
    symlinkSync(join(home, 'shared'), join(home, '.claude/skills'), 'dir')
  })

  const shared = join(home, 'shared')
  mkdirSync(join(home, 'v2/skills'), { recursive: true })
  rmSync(shared)
  symlinkSync(join(home, 'v2/skills'), shared, 'dir')
  const message = unnamed(home, join(home, '.claude/skills/review-check'))
  expectStops(cwd, scope, message)

  expect(run(cwd, 'doctor', ...scope).stdout).toContain(
    `Recorded skill install stops atlas sync. ${message}`,
  )

  rmSync(shared)
  symlinkSync(join(home, 'v1/skills'), shared, 'dir')
  expectRecovered(cwd, scope, home)
})

// ~/.claude/skills links to ~/current, and ~/current led to ~/original. The
// user then replaced ~/current with a folder that Atlas may not search. The
// text of ~/.claude/skills names a plain folder now, which was a link when
// the install started, so the text cannot show which entry changed. The
// message names no link. Linux realpath resolves the link, so doctor scans
// ~/current and fails on it first, which is issue #54. Only macOS checks
// doctor's line until that fix lands.
test.skipIf(unreadable)(
  'sync names no host skill folder link to a folder Atlas may not search',
  () => {
    const { cwd, home, scope } = personalUpdate((home) => {
      mkdirSync(join(home, 'original'))
      mkdirSync(join(home, '.claude'))
      symlinkSync(join(home, 'original'), join(home, 'current'), 'dir')
      symlinkSync(join(home, 'current'), join(home, '.claude/skills'), 'dir')
    })

    const current = join(home, 'current')
    rmSync(current)
    mkdirSync(current)
    const message = unnamed(home, join(home, '.claude/skills/review-check'))

    withoutAccess(current, () => {
      expectStops(cwd, scope, message)

      if (process.platform !== 'darwin') return

      expect(run(cwd, 'doctor', ...scope).stdout).toContain(
        `Recorded skill install stops atlas sync. ${message}`,
      )
    })

    rmSync(current, { recursive: true })
    symlinkSync(join(home, 'original'), current, 'dir')
    expectRecovered(cwd, scope, home)
  },
)

// Whether this disk finds a file under a name in another case.
function caseInsensitiveDisk() {
  const folder = fixture()
  writeFileSync(join(folder, 'probe'), '')

  return existsSync(join(folder, 'PROBE'))
}

// ~/.claude/Skills is a plain folder, which ~/.claude/skills reaches on a
// disk that folds case. The user moved it aside, so no link lies along the
// path, and the message does not say that the path goes through one.
// Windows keeps the spelling it is given, so the route keeps that spelling.
test.skipIf(!caseInsensitiveDisk() || process.platform === 'win32')(
  'sync names no link for a plain host skill folder moved aside on a disk that folds case',
  () => {
    const { cwd, home, scope } = personalUpdate((home) => {
      mkdirSync(join(home, '.claude/Skills'), { recursive: true })
    })

    const folder = join(home, '.claude/Skills')
    renameSync(folder, join(home, 'skills-aside'))
    const message = unnamed(home, join(home, '.claude/skills/review-check'))
    expectStops(cwd, scope, message)

    expect(run(cwd, 'doctor', ...scope).stdout).toContain(
      `Recorded skill install stops atlas sync. ${message}`,
    )

    renameSync(join(home, 'skills-aside'), folder)
    expectRecovered(cwd, scope, home)
  },
)
