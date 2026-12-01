import { join, sep } from 'node:path'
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

const { test, directory } = homesSupport

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

// Root reads every folder, so the access cases need an ordinary user.
const root = process.getuid?.() === 0

const why =
  'Recovery moves files only through the path the install recorded, so every rerun stops here while the link stays.'

const unnamedWhy =
  'Recovery moves files only through the path the install recorded, so every rerun stops here until that path is back as it was.'

// A personal Claude update that stopped after it staged a file. links
// builds the user's host folder links before the install.
function personalUpdate(home: string, links: () => void) {
  const cwd = fixture()
  const scope = ['--scope', 'user', '--home', home]
  const source = localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)
  links()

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

  return { cwd, scope }
}

function expectRecovered(cwd: string, scope: string[], home: string) {
  const sync = run(cwd, 'sync', ...scope)
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(readdirSync(join(home, '.atlas/skill-transactions'))).toEqual([])
}

function caseInsensitiveDisk() {
  const folder = fixture()
  writeFileSync(join(folder, 'probe'), '')

  return existsSync(join(folder, 'PROBE'))
}

// Windows keeps the spelling it is given, so this rename keeps the route.
test.skipIf(!caseInsensitiveDisk() || process.platform === 'win32')(
  'sync and doctor say to restore the spelling of a renamed host link target',
  () => {
    const home = homeFixture()
    const claude = join(home, '.claude/skills')
    const recorded = join(home, 'original')
    const renamed = join(home, 'Original')

    const { cwd, scope } = personalUpdate(home, () => {
      mkdirSync(recorded)
      mkdirSync(join(home, '.claude'))
      symlinkSync(recorded, claude, 'dir')
    })

    renameSync(recorded, renamed)

    const message = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install reaches ${shownPath(renamed)}. The install recorded that folder as ${shownPath(recorded)}. Rename the folder to the recorded spelling. Then run atlas sync --scope user.`
    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(1)
    expect(sync.stderr).toContain(message)

    const doctor = run(cwd, 'doctor', ...scope)
    expect(doctor.code).toBe(1)

    expect(doctor.stdout).toContain(
      `Recorded skill install stops atlas sync. ${message}`,
    )

    renameSync(renamed, recorded)
    expectRecovered(cwd, scope, home)
  },
)

// ~/.claude/skills led to ~/.agents/skills, and the user pointed it at
// ~/.agents/skills/missing/.. instead. The text of that link names the
// recorded folder, but the link does not resolve, so it is broken. Windows
// removes the '..' from a link's target before it follows it, so there the
// link leads to the recorded folder and sync recovers.
test.skipIf(process.platform === 'win32')(
  'sync names a host skill folder link through a missing folder',
  () => {
    const home = homeFixture()
    const claude = join(home, '.claude/skills')
    const agents = join(home, '.agents/skills')

    const { cwd, scope } = personalUpdate(home, () => {
      mkdirSync(agents, { recursive: true })
      mkdirSync(join(home, '.claude'))
      symlinkSync(agents, claude, 'dir')
    })

    renameSync(claude, join(home, 'link-aside'))
    // join would drop the .. segment, so the link text keeps it as written.
    symlinkSync(`${agents}${sep}missing${sep}..`, claude, 'dir')

    const message = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install leads through the link ${shownPath(claude)}. That link no longer leads to ${shownPath(agents)}. ${why} Make the link lead to ${shownPath(agents)} again. Then run atlas sync --scope user.`

    for (const attempt of [
      run(cwd, 'sync', ...scope),
      run(cwd, 'sync', ...scope),
    ]) {
      expect(attempt.code).toBe(1)
      expect(attempt.stderr).toContain(message)
    }

    expect(run(cwd, 'doctor', ...scope).stdout).toContain(
      `Recorded skill install stops atlas sync. ${message}`,
    )

    renameSync(claude, join(home, 'broken-link'))
    symlinkSync(agents, claude, 'dir')
    expectRecovered(cwd, scope, home)
  },
)

// The user pointed ~/.claude/skills at a file or at itself. Atlas cannot
// read the copy's path right inside that link, so the link is the cause and
// the message names it.
test.each(['file', 'itself'] as const)(
  'sync names a host skill folder link to %s',
  (kind) => {
    const home = homeFixture()
    const claude = join(home, '.claude/skills')
    const agents = join(home, '.agents/skills')

    const { cwd, scope } = personalUpdate(home, () => {
      mkdirSync(agents, { recursive: true })
      mkdirSync(join(home, '.claude'))
      symlinkSync(agents, claude, 'dir')
    })

    renameSync(claude, join(home, 'link-aside'))

    if (kind === 'file') {
      writeFileSync(join(home, 'file'), 'Not a folder.\n')
      symlinkSync(join(home, 'file'), claude, 'dir')
    } else symlinkSync(claude, claude, 'dir')

    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(1)

    expect(sync.stderr).toContain(
      `leads through the link ${shownPath(claude)}. That link no longer leads to ${shownPath(agents)}.`,
    )

    renameSync(claude, join(home, 'broken-link'))
    symlinkSync(agents, claude, 'dir')
    expectRecovered(cwd, scope, home)
  },
)

// The home is a link to a real folder, and ~/.claude/skills is the user's
// relative link to ../.agents/skills, which still leads to the recorded
// folder. Atlas may not search ~/.agents, so it cannot resolve the link and
// never blames it. The message names the staging path instead.
test.skipIf(root)(
  'sync does not blame an unchanged relative link in a linked home that it cannot resolve',
  () => {
    const real = homeFixture()
    const home = join(directory('atlas-link-'), 'home')
    symlinkSync(real, home, 'dir')
    const agents = join(real, '.agents')

    const { cwd, scope } = personalUpdate(home, () => {
      mkdirSync(join(agents, 'skills'), { recursive: true })
      mkdirSync(join(home, '.claude'))
      symlinkSync('../.agents/skills', join(home, '.claude/skills'), 'dir')
    })

    const [stage] = readdirSync(join(agents, 'skills')).filter((name) =>
      name.startsWith('.atlas-staging-'),
    )

    expect(stage).toBeDefined()

    withoutAccess(agents, () => {
      for (const command of ['sync', 'doctor']) {
        const result = run(cwd, command, ...scope)
        const output = result.stdout + result.stderr
        expect(output).not.toContain('no longer leads')
        expect(output).not.toContain('Make the link lead')
      }

      expect(run(cwd, 'sync', ...scope).stderr).toContain(
        `Atlas cannot read the staging folder ${shownPath(join(agents, 'skills', stage!))} from an interrupted install. That folder may hold the skill copy from before the install. Atlas keeps the record and stops on every rerun. Give Atlas access to every folder along that path. Then run atlas sync --scope user.`,
      )
    })

    expectRecovered(cwd, scope, real)
  },
)

// ~/.claude led to ~/my-claude, and ~/my-claude/skills led to
// ~/.agents/skills. Neither link changed, but Atlas may not search
// ~/my-claude. Atlas cannot show that ~/.claude changed, so it names no
// link.
test.skipIf(root)(
  'sync does not blame an unchanged link above a folder it cannot search',
  () => {
    const home = homeFixture()
    const mine = join(home, 'my-claude')

    const { cwd, scope } = personalUpdate(home, () => {
      mkdirSync(mine)
      mkdirSync(join(home, '.agents/skills'), { recursive: true })
      symlinkSync(join(home, '.agents/skills'), join(mine, 'skills'), 'dir')
      symlinkSync(mine, join(home, '.claude'), 'dir')
    })

    withoutAccess(mine, () => {
      const sync = run(cwd, 'sync', ...scope)
      expect(sync.code).toBe(1)

      for (const output of [sync.stderr, run(cwd, 'doctor', ...scope).stdout]) {
        expect(output).not.toContain('leads through the link')
        expect(output).not.toContain('A link or folder along that path changed')
      }
    })

    expectRecovered(cwd, scope, home)
  },
)

// ~/.claude led to ~/my-claude, and ~/my-claude/skills led to
// ~/shared-skills, so the recorded destination does not end with
// .claude/skills. The user then pointed ~/.claude at another folder. The
// message for a link above the host skill folder names neither that link
// nor a folder, so it needs no recorded target.
test('sync names no link above a host skill folder whose target it cannot derive', () => {
  const home = homeFixture()
  const claude = join(home, '.claude')
  const mine = join(home, 'my-claude')

  const { cwd, scope } = personalUpdate(home, () => {
    mkdirSync(mine)
    mkdirSync(join(home, 'shared-skills'))
    symlinkSync(join(home, 'shared-skills'), join(mine, 'skills'), 'dir')
    symlinkSync(mine, claude, 'dir')
  })

  mkdirSync(join(home, 'other'))
  renameSync(claude, join(home, 'link-aside'))
  symlinkSync(join(home, 'other'), claude, 'dir')

  const message = `Skill destination "${shownPath(join(claude, 'skills/review-check'))}" of an interrupted install goes through a link. A link or folder along that path changed after the install started. ${unnamedWhy} Put each link and folder along that path back as it was when the install started. Then run atlas sync --scope user.`

  const sync = run(cwd, 'sync', ...scope)
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain(message)
  expect(sync.stderr).not.toContain('changed during reconciliation')

  expect(run(cwd, 'doctor', ...scope).stdout).toContain(
    `Recorded skill install stops atlas sync. ${message}`,
  )

  renameSync(claude, join(home, 'other-link'))
  symlinkSync(mine, claude, 'dir')
  expectRecovered(cwd, scope, home)
})
