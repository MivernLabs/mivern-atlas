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
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

const why =
  'Recovery moves files only through the path the install recorded, so every rerun stops here until that path is back as it was.'

// A personal Claude update through ~/.claude linked to ~/my-claude that
// stopped after it staged a file. skills builds ~/my-claude/skills before
// the install.
function chainedUpdate(skills: (home: string, mine: string) => void) {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  const source = localSkill(cwd)
  const mine = join(home, 'my-claude')
  expect(run(cwd, 'init', ...scope).code).toBe(0)
  mkdirSync(mine)
  skills(home, mine)
  symlinkSync(mine, join(home, '.claude'), 'dir')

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

  return { cwd, home, scope, mine }
}

// ~/.claude still leads to ~/my-claude, so the message never names it. The
// journal cannot show which link along the path changed, so it names none.
function expectUnblamed(cwd: string, home: string, scope: string[]) {
  const claude = join(home, '.claude')

  const message = `Skill destination "${shownPath(join(claude, 'skills/review-check'))}" of an interrupted install no longer leads to the folder that the install recorded. A link or folder along that path changed after the install started. ${why} Put each link and folder along that path back as it was when the install started. Then run atlas sync --scope user --home ${shellArgument(home)}.`

  for (const attempt of [
    run(cwd, 'sync', ...scope),
    run(cwd, 'sync', ...scope),
  ]) {
    expect(attempt.code).toBe(1)
    expect(attempt.stderr).toContain(message)
    expect(attempt.stderr).not.toContain('leads through the link')
  }

  const doctor = run(cwd, 'doctor', ...scope)
  expect(doctor.code).toBe(1)
  expect(doctor.stdout).not.toContain('leads through the link')

  expect(doctor.stdout).toContain(
    `Recorded skill install stops atlas sync. ${message}`,
  )
}

function expectRecovered(cwd: string, home: string, scope: string[]) {
  const sync = run(cwd, 'sync', ...scope)
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(readdirSync(join(home, '.atlas/skill-transactions'))).toEqual([])
}

// ~/my-claude/skills led to ~/shared-skills or to ~/.agents/skills, and the
// user then moved only that inner link aside or replaced it with a plain
// folder. Putting the inner link back lets recovery run.
test.each([
  ['shared-skills', 'moved aside'],
  ['shared-skills', 'replaced with a folder'],
  ['.agents/skills', 'moved aside'],
  ['.agents/skills', 'replaced with a folder'],
] as const)(
  'sync names no link when a link to %s below ~/.claude is %s',
  (target, change) => {
    const { cwd, home, scope, mine } = chainedUpdate((home, mine) => {
      mkdirSync(join(home, target), { recursive: true })
      symlinkSync(join(home, target), join(mine, 'skills'), 'dir')
    })

    const skills = join(mine, 'skills')
    const aside = join(home, 'skills-link-aside')
    renameSync(skills, aside)

    if (change === 'replaced with a folder') mkdirSync(skills)

    expectUnblamed(cwd, home, scope)

    if (change === 'replaced with a folder')
      renameSync(skills, join(home, 'skills-folder-aside'))

    renameSync(aside, skills)
    expectRecovered(cwd, home, scope)
  },
)

// Whether this disk finds a file under a name in another case.
function caseInsensitiveDisk() {
  const folder = fixture()
  writeFileSync(join(folder, 'probe'), '')

  return existsSync(join(folder, 'PROBE'))
}

// ~/my-claude/skills is a plain folder, and the user renamed it to Skills.
// ~/.claude/skills still reaches it on a disk that folds case, but its
// physical path no longer matches the recorded one.
// Windows keeps the spelling it is given, so a case-only rename keeps the route.
test.skipIf(!caseInsensitiveDisk() || process.platform === 'win32')(
  'sync names no link when the folder below ~/.claude changes case',
  () => {
    const { cwd, home, scope, mine } = chainedUpdate((_home, mine) => {
      mkdirSync(join(mine, 'skills'))
    })

    renameSync(join(mine, 'skills'), join(mine, 'Skills'))
    expectUnblamed(cwd, home, scope)

    renameSync(join(mine, 'Skills'), join(mine, 'skills'))
    expectRecovered(cwd, home, scope)
  },
)
