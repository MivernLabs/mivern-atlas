import { join } from 'node:path'
import {
  mkdirSync,
  readdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run, interruptRemoval } = skillsSupport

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

  const base = join(cwd, '.agents/skills')

  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()

  const aside = join(cwd, '.agents/skills-aside')
  renameSync(base, aside)

  return { cwd, base, aside, staging: join(base, stage!) }
}

function stagingMessage(staging: string, link: string) {
  return `Skill staging folder ${shownPath(staging)} of an interrupted removal leads through the link ${shownPath(link)}. Atlas cannot follow that link. Recovery reads that folder only through the path the removal recorded, so every rerun stops here while the link stays. Replace the link with the original folder, or move the link aside. Then run atlas sync.`
}

function expectStops(cwd: string, message: string) {
  for (const attempt of [run(cwd, 'sync'), run(cwd, 'sync')]) {
    expect(attempt.code).toBe(1)
    expect(attempt.stderr).toContain(message)
    expect(attempt.stderr).not.toContain('ENOTDIR')
    expect(attempt.stderr).not.toContain('ELOOP')
  }

  expect(run(cwd, 'doctor').stdout).toContain(
    `Recorded skill removal stops atlas sync. ${message}`,
  )
}

// Atlas recorded the staging folder's physical path, so a link along it is
// a change made after the removal started, and the message names it. This
// Mac shows the error a path through a link to a file gives on macOS and
// Linux. Windows may report another error, which this case does not cover.
for (const step of ['restored', 'moved aside'] as const)
  test.skipIf(process.platform === 'win32')(
    `sync names a link to a file in place of the host folder of a removal journal, then recovers once the link is ${step}`,
    () => {
      const { cwd, base, aside, staging } = interruptedRemoval()
      writeFileSync(join(cwd, 'file'), 'Not a folder.\n')
      symlinkSync(join(cwd, 'file'), base, 'dir')

      expectStops(cwd, stagingMessage(staging, base))

      renameSync(base, join(cwd, 'link-aside'))

      if (step === 'restored') renameSync(aside, base)

      // The skill is still selected, so a restored folder keeps its copy with
      // a warning.
      const sync = run(cwd, 'sync')
      expect(sync.stderr).not.toContain('stops here')
      expect(sync.code).toBe(0)
      expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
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
