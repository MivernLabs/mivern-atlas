import { join } from 'node:path'
import {
  mkdirSync,
  readlinkSync,
  realpathSync,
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
} from '../support/index.ts'

const { homeTest, test } = homesSupport
const { homeFixture, run, personalUpdate, expectRecovered } = skillsSupport

const why =
  'Recovery moves files only through the path the install recorded, so every rerun stops here while the link stays.'

function expectTargetStop(
  cwd: string,
  scope: string[],
  claude: string,
  step: string,
) {
  const home = scope[3]!
  const message = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install uses a link that still names its recorded target. ${step} Then run atlas sync --scope user --home ${shellArgument(home)}.`

  const sync = run(cwd, 'sync', ...scope)
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain(message)
  expect(sync.stderr).not.toContain('Make the link lead')
  expect(sync.stderr).not.toContain('Report this error')

  const doctor = run(cwd, 'doctor', ...scope)
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `Recorded skill install stops atlas sync. ${message}`,
  )

  expect(doctor.stdout).not.toContain('Make the link lead')
  expect(doctor.stdout).not.toContain('changed during reconciliation')
}

homeTest('restore the missing folder at the end of a host link chain', () => {
  const home = homeFixture()
  const claude = join(home, '.claude/skills')
  const agents = join(home, '.agents/skills')
  const target = join(realpathSync(home), 'dotfiles/skills')
  const aside = join(home, 'aside')

  const { cwd, scope } = personalUpdate(home, () => {
    mkdirSync(target, { recursive: true })
    mkdirSync(join(home, '.claude'))
    mkdirSync(join(home, '.agents'))
    symlinkSync(agents, claude, 'dir')
    symlinkSync(join('..', 'dotfiles', 'skills'), agents, 'dir')
  })

  const originalLinks = [readlinkSync(claude), readlinkSync(agents)]
  renameSync(target, aside)

  expectTargetStop(
    cwd,
    scope,
    claude,
    `The recorded target folder ${shownPath(target)} is missing. Put it back.`,
  )

  renameSync(aside, target)
  expectRecovered(cwd, scope, home)
  expect([readlinkSync(claude), readlinkSync(agents)]).toEqual(originalLinks)
})

homeTest('restore the recorded target folder when a file replaced it', () => {
  const home = homeFixture()
  const claude = join(home, '.claude/skills')
  const target = join(realpathSync(home), 'dev/original')
  const aside = join(home, 'aside')

  const { cwd, scope } = personalUpdate(home, () => {
    mkdirSync(target, { recursive: true })
    mkdirSync(join(home, '.claude'))
    symlinkSync(target, claude, 'dir')
  })

  renameSync(target, aside)
  writeFileSync(target, 'A file in place of the recorded target.\n')

  expectTargetStop(
    cwd,
    scope,
    claude,
    `A file replaced the recorded target folder ${shownPath(target)}. Put that folder back.`,
  )

  renameSync(target, join(home, 'file-aside'))
  renameSync(aside, target)
  expectRecovered(cwd, scope, home)
})

homeTest.each(['missing target', 'file at the target parent'] as const)(
  'sync and doctor explain how to restore the recorded target path with a %s',
  (change) => {
    const home = homeFixture()
    const claude = join(home, '.claude/skills')
    const parent = join(realpathSync(home), 'dev')
    const target = join(parent, 'original')
    const aside = join(home, 'aside')

    const { cwd, scope } = personalUpdate(home, () => {
      mkdirSync(target, { recursive: true })
      mkdirSync(join(home, '.claude'))
      symlinkSync(join('..', 'dev', 'original'), claude, 'dir')
    })

    const missing = change === 'missing target'
    renameSync(missing ? target : parent, aside)

    if (!missing) writeFileSync(parent, 'A file at the recorded parent.\n')

    const step = missing
      ? `The recorded target folder ${shownPath(target)} is missing. Put it back.`
      : `A file replaced the folder ${shownPath(parent)} along the recorded target path ${shownPath(target)}. Put that folder back.`

    expectTargetStop(cwd, scope, claude, step)

    if (!missing) rmSync(parent)

    renameSync(aside, missing ? target : parent)
    expectRecovered(cwd, scope, home)
  },
)

test('sync recovers after pointing the host link directly at the recorded target', () => {
  const home = homeFixture()
  const claude = join(home, '.claude/skills')
  const current = join(home, 'current')
  const original = join(home, 'original')

  const { cwd, scope } = personalUpdate(home, () => {
    mkdirSync(original)
    mkdirSync(join(home, '.claude'))
    symlinkSync(original, current, 'dir')
    symlinkSync(current, claude, 'dir')
  })

  renameSync(current, join(home, 'current-link-aside'))
  mkdirSync(current)

  const message = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install leads through the link ${shownPath(claude)}. That link no longer leads to ${shownPath(original)}. ${why} Make the link lead to ${shownPath(original)} again. Then run atlas sync --scope user --home ${shellArgument(home)}.`

  const sync = run(cwd, 'sync', ...scope)
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain(message)

  const doctor = run(cwd, 'doctor', ...scope)
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `Recorded skill install stops atlas sync. ${message}`,
  )

  renameSync(claude, join(home, 'host-link-aside'))
  symlinkSync(original, claude, 'dir')
  expectRecovered(cwd, scope, home)
})
