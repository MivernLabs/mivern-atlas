import { join, sep } from 'node:path'
import {
  mkdirSync,
  readdirSync,
  rmSync,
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

const { test, directory } = homesSupport

const { homeFixture, run, personalUpdate, expectRecovered } = skillsSupport

// Root reads every folder, so the access cases need an ordinary user.
const root = process.getuid?.() === 0

const why =
  'Recovery moves files only through the path the install recorded, so every rerun stops here while the link stays.'

const unnamedWhy =
  'Recovery moves files only through the path the install recorded, so every rerun stops here until that path is back as it was.'

function changedLinkWithRecordedParent() {
  const home = homeFixture()
  const claude = join(home, '.claude/skills')
  const parent = join(home, 'parent')
  const recorded = join(parent, 'original')
  const other = join(home, 'other')

  const { cwd, scope } = personalUpdate(home, () => {
    mkdirSync(recorded, { recursive: true })
    mkdirSync(join(home, '.claude'))
    symlinkSync(recorded, claude, 'dir')
  })

  mkdirSync(other)
  renameSync(claude, join(home, 'link-aside'))
  symlinkSync(other, claude, 'dir')

  return { cwd, scope, home, claude, parent, recorded }
}

function expectChangedLink({
  cwd,
  scope,
  home,
  claude,
  recorded,
}: ReturnType<typeof changedLinkWithRecordedParent>) {
  const message = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install leads through the link ${shownPath(claude)}. That link no longer leads to ${shownPath(recorded)}. ${why} Make the link lead to ${shownPath(recorded)} again. Then run atlas sync --scope user --home ${shellArgument(home)}.`

  const sync = run(cwd, 'sync', ...scope)
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain(message)
  expect(sync.stderr).not.toContain('ENOTDIR')

  const doctor = run(cwd, 'doctor', ...scope)
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `Recorded skill install stops atlas sync. ${message}`,
  )

  expect(doctor.stdout).not.toContain('changed during reconciliation')
  expect(doctor.stdout).not.toContain('ENOTDIR')
}

test('sync names the changed link when a file replaced the recorded parent', () => {
  const scenario = changedLinkWithRecordedParent()
  const { home, parent, claude, cwd, scope, recorded } = scenario
  const aside = join(home, 'parent-aside')
  renameSync(parent, aside)
  writeFileSync(parent, 'A file at the recorded parent.\n')

  expectChangedLink(scenario)

  rmSync(parent)
  renameSync(aside, parent)
  rmSync(claude)
  symlinkSync(recorded, claude, 'dir')
  expectRecovered(cwd, scope, home)
})

test.skipIf(root)(
  'sync names the changed link when it cannot search the recorded parent',
  () => {
    const scenario = changedLinkWithRecordedParent()
    const { home, parent, claude, cwd, scope, recorded } = scenario

    withoutAccess(parent, () => expectChangedLink(scenario))

    rmSync(claude)
    symlinkSync(recorded, claude, 'dir')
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

    const message = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install leads through the link ${shownPath(claude)}. That link no longer leads to ${shownPath(agents)}. ${why} Make the link lead to ${shownPath(agents)} again. Then run atlas sync --scope user --home ${shellArgument(home)}.`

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
        `Atlas cannot read the staging folder ${shownPath(join(agents, 'skills', stage!))} from an interrupted install. That folder may hold the skill copy from before the install. Atlas keeps the journal and stops on every rerun. Give Atlas access to every folder along that path. Then run atlas sync --scope user --home ${shellArgument(home)}.`,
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

  const message = `Skill destination "${shownPath(join(claude, 'skills/review-check'))}" of an interrupted install no longer leads to the folder that the install recorded. A link or folder along that path changed after the install started. ${unnamedWhy} Put each link and folder along that path back as it was when the install started. Then run atlas sync --scope user --home ${shellArgument(home)}.`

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
