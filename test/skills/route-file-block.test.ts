import { dirname, join } from 'node:path'
import {
  mkdirSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  homesSupport,
  keptRemovalSupport,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { homeTest, test } = homesSupport
const { homeFixture, run, personalUpdate, expectRecovered } = skillsSupport

const { personalCopy, projectCopy, expectStops, expectRestored } =
  keptRemovalSupport

homeTest.each(['host folder', 'parent folder'] as const)(
  'restore a plain install route with a file at the %s',
  (where) => {
    const home = homeFixture()
    const claude = join(home, '.claude/skills')
    const target = join(realpathSync(home), '.claude/skills')
    const file = where === 'host folder' ? target : dirname(target)
    const aside = join(home, 'folder-aside')

    const { cwd, scope } = personalUpdate(home, () => {
      mkdirSync(claude, { recursive: true })
    })

    renameSync(file, aside)
    writeFileSync(file, 'A file in place of a folder.\n')

    const step =
      where === 'host folder'
        ? `A file replaced the recorded target folder ${shownPath(target)}. Put that folder back.`
        : `A file replaced the folder ${shownPath(file)} along the recorded target path ${shownPath(target)}. Put that folder back.`

    const message = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install is blocked. ${step} Then run atlas sync --scope user --home ${shellArgument(home)}.`

    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(1)
    expect(sync.stderr).toContain(message)
    expect(sync.stderr).not.toContain('Report this error')
    expect(sync.stderr).not.toContain('Atlas wrote the guidance')

    expectJournalStop(cwd, scope, 'install', message)

    renameSync(file, join(home, 'file-aside'))
    renameSync(aside, file)
    expectRecovered(cwd, scope, home)
  },
)

homeTest.each(['target folder', 'parent folder'] as const)(
  'restore a linked removal route with a file at the %s',
  (where) => {
    const { cwd, home, scope, agents, claude } = personalCopy()
    const target = realpathSync(agents)
    const file = where === 'target folder' ? target : dirname(target)
    const aside = join(home, 'folder-aside')

    renameSync(file, aside)
    writeFileSync(file, 'A file in place of a folder.\n')

    const step =
      where === 'target folder'
        ? `A file replaced the recorded target folder ${shownPath(target)}. Put that folder back.`
        : `A file replaced the folder ${shownPath(file)} along the recorded target path ${shownPath(target)}. Put that folder back.`

    const message = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted removal uses a link that still names its recorded target. ${step} Then run atlas sync --scope user --home ${shellArgument(home)}.`

    expectStops(cwd, scope, message)
    expectJournalStop(cwd, scope, 'removal', message)

    renameSync(file, join(home, 'file-aside'))
    renameSync(aside, file)
    expectRestored(cwd, scope, join(agents, 'review-check'))
  },
)

homeTest.each(['host folder', 'parent folder'] as const)(
  'restore a plain removal route with a file at the %s',
  (where) => {
    const { cwd, home, scope, claude, skills } = personalCopy(
      homeFixture(),
      'plain',
    )

    const target = realpathSync(skills)
    const file = where === 'host folder' ? target : dirname(target)
    const aside = join(home, 'folder-aside')

    renameSync(file, aside)
    writeFileSync(file, 'A file in place of a folder.\n')

    const step =
      where === 'host folder'
        ? `A file replaced the recorded target folder ${shownPath(target)}. Put that folder back.`
        : `A file replaced the folder ${shownPath(file)} along the recorded target path ${shownPath(target)}. Put that folder back.`

    const message = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted removal is blocked. ${step} Then run atlas sync --scope user --home ${shellArgument(home)}.`

    expectStops(cwd, scope, message)
    expectJournalStop(cwd, scope, 'removal', message)

    renameSync(file, join(home, 'file-aside'))
    renameSync(aside, file)
    expectRestored(cwd, scope, join(skills, 'review-check'))
  },
)

homeTest(
  'restore a folder above a linked host folder when a file replaced it',
  () => {
    const home = homeFixture()
    const parent = join(home, '.claude')
    const claude = join(parent, 'skills')
    const agents = join(home, '.agents/skills')
    const aside = join(home, 'folder-aside')

    const { cwd, scope } = personalUpdate(home, () => {
      mkdirSync(agents, { recursive: true })
      mkdirSync(parent)
      symlinkSync(agents, claude, 'dir')
    })

    renameSync(parent, aside)
    writeFileSync(parent, 'A file in place of a folder.\n')

    const message = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install is blocked. A file replaced the folder ${shownPath(parent)} along the requested host path ${shownPath(claude)}. Put that folder back. Then run atlas sync --scope user --home ${shellArgument(home)}.`
    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(1)
    expect(sync.stderr).toContain(message)
    expect(sync.stderr).not.toContain('Report this error')
    expect(sync.stderr).not.toContain('Atlas wrote the guidance')

    expectJournalStop(cwd, scope, 'install', message)

    renameSync(parent, join(home, 'file-aside'))
    renameSync(aside, parent)
    expectRecovered(cwd, scope, home)
  },
)

test.each(['host folder', 'parent folder'] as const)(
  'restore a project removal route with a file at the %s',
  (where) => {
    const { cwd, agents, copy } = projectCopy()
    const target = dirname(copy)
    const file = where === 'host folder' ? target : agents
    const aside = join(cwd, 'folder-aside')

    renameSync(file, aside)
    writeFileSync(file, 'A file in place of a folder.\n')

    const step =
      where === 'host folder'
        ? `A file replaced the recorded target folder ${shownPath(target)}. Put that folder back.`
        : `A file replaced the folder ${shownPath(file)} along the recorded target path ${shownPath(target)}. Put that folder back.`

    const message = `Skill destination "${shownPath(copy)}" of an interrupted removal is blocked. ${step} Then run atlas sync.`

    expectStops(cwd, [], message)
    expectJournalStop(cwd, [], 'removal', message)

    renameSync(file, join(cwd, 'file-aside'))
    renameSync(aside, file)
    expectRestored(cwd, [], copy)
  },
)

function expectJournalStop(
  cwd: string,
  scope: string[],
  kind: string,
  message: string,
) {
  const doctor = run(cwd, 'doctor', ...scope)
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `Recorded skill ${kind} stops atlas sync. ${message}`,
  )

  expect(
    doctor.stdout.match(/Recorded skill .* stops atlas sync\./g),
  ).toHaveLength(1)

  expect(doctor.stdout).not.toContain('changed during reconciliation')
  expect(doctor.stdout).not.toContain('ENOTDIR')
}
