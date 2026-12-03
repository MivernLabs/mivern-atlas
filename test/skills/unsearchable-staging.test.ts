import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  symlinkSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { discardMessage } from '../../src/skills/removal/index.ts'
import {
  unprovenStaging,
  unprovenStagingAdvice,
} from '../../src/skills/unproven-staging.ts'
import { homesSupport, skillsSupport, withoutAccess } from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run, interrupt } = skillsSupport

// Root reads every folder, so these cases need an ordinary user.
const root = process.getuid?.() === 0

// An install stopped before it recorded its staging folder, and the user
// replaced the host skill folder with a link to a folder Atlas cannot
// search. Atlas cannot read the staging path, so it keeps whatever sits
// there without a command and drops the journal, and a rerun runs normally.
test.skipIf(root)(
  'sync drops an install journal without a staging identity behind an unsearchable linked host folder',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    interrupt(
      cwd,
      'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStaging: () => process.exit(75) })',
    )

    const base = join(cwd, '.agents/skills')
    const moved = join(cwd, 'moved-skills')
    renameSync(base, moved)
    symlinkSync(moved, base, 'dir')

    const linked =
      'Its path leads through a link, so Atlas gives no command that deletes it.'

    withoutAccess(moved, () => {
      // Doctor runs its other checks and gives sync's advice for the folder
      // it cannot read.
      const doctor = run(cwd, 'doctor')
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).not.toContain('EACCES')
      expect(doctor.stdout).not.toContain('EPERM')

      expect(doctor.stdout).toContain(
        "Recorded skill install stopped before it recorded its staging folder's identity. atlas sync drops this record and leaves the skill copy as it is.",
      )

      expect(doctor.stdout).toContain(
        `Skill staging directory belongs to a recorded install that stopped before it recorded this folder's identity. atlas sync drops this record and leaves this folder. atlas sync changes no skill while a selected skill fails to load or to plan its install.\n${linked}`,
      )

      expect(doctor.stdout).not.toContain('rm -r')
      expect(doctor.stdout).not.toContain('Remove-Item')
      expect(doctor.code).toBe(0)

      const sync = run(cwd, 'sync')
      expect(sync.code).toBe(0)

      expect(sync.stderr).toContain(
        'Discarded the record of an interrupted install',
      )

      expect(sync.stderr).toContain(linked)

      expect(sync.stdout + sync.stderr).not.toContain('rm -r')
      expect(sync.stdout + sync.stderr).not.toContain('Remove-Item')
      expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])
      expect(run(cwd, 'sync').code).toBe(0)
    })

    const [stage] = readdirSync(moved).filter((name) =>
      name.startsWith('.atlas-staging-'),
    )

    expect(stage).toBeDefined()
  },
)

// Planning found no folder to advise on, and the folder above the staging
// path then became unsearchable. The message makes cleanup's own check, so
// it reports no removal and does not fail. A Windows Dev Drive still lets the
// runner read the folder through the deny entry, and the message then
// reports the removal that cleanup makes.
test.skipIf(root)(
  'discardMessage reports no removal for a staging path it cannot read',
  () => {
    const base = join(fixture(), 'skills')
    const staging = join(base, '.atlas-staging-review-check.id')
    mkdirSync(staging, { recursive: true })

    const { message, readable } = withoutAccess(base, () => ({
      message: discardMessage(['the record'], { staging }, false),
      readable: canList(staging),
    }))

    expect(message).toEqual({
      tone: 'info',
      parts: [
        'Discarded ',
        'the record',
        '.',
        readable ? ' Removed its empty staging folder.' : '',
      ],
    })

    // Only Windows grants that read, so the case holds elsewhere.
    if (process.platform !== 'win32') expect(readable).toBe(false)

    expect(existsSync(staging)).toBe(true)
  },
)

function canList(path: string) {
  try {
    readdirSync(path)

    return true
  } catch {
    return false
  }
}

// A folder above the staging path that Atlas may not search, and no link.
// Atlas cannot tell where the path leads, so it says that it cannot read
// the folder instead of saying that the path leads through a link, and it
// still gives no command.
test.skipIf(root || process.platform === 'win32')(
  'unprovenStaging reports an unresolvable folder above the staging path as unreadable',
  () => {
    const agents = join(fixture(), '.agents')
    const staging = join(agents, 'skills/.atlas-staging-review-check.id')
    mkdirSync(staging, { recursive: true })

    const found = withoutAccess(agents, () => unprovenStaging(staging))
    const advice = unprovenStagingAdvice(found)

    expect(found).toBe('unreadable')

    expect(advice).toEqual([
      '\nAtlas cannot read what it holds, so Atlas gives no command that deletes it.',
    ])
  },
)
