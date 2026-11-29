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

    withoutAccess(moved, () => {
      const doctor = run(cwd, 'doctor').stdout
      expect(doctor).not.toContain('rm -r')
      expect(doctor).not.toContain('Remove-Item')

      const sync = run(cwd, 'sync')
      expect(sync.stderr).toBe('')
      expect(sync.code).toBe(0)

      expect(sync.stdout).toContain(
        'Discarded the record of an interrupted install',
      )

      expect(sync.stdout).toContain(
        'Its path leads through a link, so Atlas gives no command that deletes it.',
      )

      expect(sync.stdout).not.toContain('rm -r')
      expect(sync.stdout).not.toContain('Remove-Item')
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
