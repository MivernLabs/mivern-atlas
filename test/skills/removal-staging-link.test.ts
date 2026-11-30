import { join } from 'node:path'
import { readdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run, interruptRemoval } = skillsSupport

// A project removal of a Codex copy stopped after it wrote its journal. The
// user then moved .agents/skills aside and put a link to a file in its
// place, so Atlas cannot read the staging path the journal recorded.
function linkedRemoval() {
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
  writeFileSync(join(cwd, 'file'), 'Not a folder.\n')
  symlinkSync(join(cwd, 'file'), base, 'dir')

  return { cwd, base, aside, staging: join(base, stage!) }
}

// Atlas recorded the staging folder's physical path, so a link along it is
// a change made after the removal started, and the message names it. This
// Mac shows the error a path through a link to a file gives on macOS and
// Linux. Windows may report another error, which this case does not cover.
for (const step of ['restored', 'moved aside'] as const)
  test.skipIf(process.platform === 'win32')(
    `sync names a link to a file in place of the host folder of a removal journal, then recovers once the link is ${step}`,
    () => {
      const { cwd, base, aside, staging } = linkedRemoval()

      const message = `Skill staging folder ${shownPath(staging)} of an interrupted removal leads through the link ${shownPath(base)}. Atlas cannot follow that link. Recovery reads that folder only through the path the removal recorded, so every rerun stops here while the link stays. Replace the link with the original folder, or move the link aside. Then run atlas sync.`

      for (const attempt of [run(cwd, 'sync'), run(cwd, 'sync')]) {
        expect(attempt.code).toBe(1)
        expect(attempt.stderr).toContain(message)
        expect(attempt.stderr).not.toContain('ENOTDIR')
      }

      expect(run(cwd, 'doctor').stdout).toContain(
        `Recorded skill removal stops atlas sync. ${message}`,
      )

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
