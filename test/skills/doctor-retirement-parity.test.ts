import {
  cpSync,
  existsSync,
  mkdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { sameDiskFolder } from '../../src/skills/retirement/folder-match.ts'
import {
  homesSupport,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, localSkill, run, selectProjectHosts, success } = skillsSupport

const skipAccess = process.getuid?.() === 0

function caseInsensitiveDisk() {
  const folder = fixture()
  writeFileSync(join(folder, 'probe'), '')

  return existsSync(join(folder, 'PROBE'))
}

const ignoresCase = caseInsensitiveDisk()

function syncMessage(result: { stderr: string }): string {
  return result.stderr
    .trim()
    .split('\n', 1)[0]!
    .replace(/^\S+\s+/, '')
}

test('doctor and sync give the same reason for keeping a retiring adopted copy', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  const copy = join(cwd, '.agents/skills/review-check')
  success(cwd, 'init')
  cpSync(source, copy, { recursive: true })
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  selectProjectHosts(cwd, ['claude'])

  const doctor = run(cwd, 'doctor')
  const preview = run(cwd, 'sync', '--dry-run')
  const synced = run(cwd, 'sync')
  const reason = 'because it was adopted.'

  expect(doctor.code, doctor.stderr).toBe(0)
  expect(preview.code, preview.stderr).toBe(0)
  expect(synced.code, synced.stderr).toBe(0)
  expect(preview.stderr).toContain(`skill copy at ${shownPath(copy)} ${reason}`)
  expect(synced.stderr).toContain(`skill copy at ${shownPath(copy)} ${reason}`)
  expect(doctor.stdout).toContain(`atlas sync keeps it ${reason}`)
  expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)
})

// On a case-insensitive disk, renaming a retiring copy only in letter case
// still matches its install record: doctor prints no delete command when the
// copy is readable, and fails with sync's exact message when a file inside
// denies reads.
test.skipIf(!ignoresCase || skipAccess)(
  'doctor matches sync for a retiring copy renamed in letter case',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')

    success(
      cwd,
      'skill',
      'add',
      './review-check',
      '--host',
      'codex',
      '--host',
      'claude',
    )

    selectProjectHosts(cwd, ['claude'])

    const renamed = join(cwd, '.agents/skills/Review-Check')
    renameSync(join(cwd, '.agents/skills/review-check'), renamed)

    const readableDoctor = run(cwd, 'doctor')
    expect(readableDoctor.code).toBe(0)
    expect(readableDoctor.stderr).toBe('')
    expect(readableDoctor.stdout).toContain('atlas sync moves or removes it.')
    expect(readableDoctor.stdout).not.toContain('rm -r')
    expect(readableDoctor.stdout).not.toContain('Remove-Item')

    withoutAccess(join(renamed, '.atlas-skill.json'), () => {
      const sync = run(cwd, 'sync', '--dry-run')
      expect(sync.code).toBe(1)

      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).toContain(syncMessage(sync))
      expect(doctor.stdout).not.toContain('rm -r')
    })

    withoutAccess(join(renamed, 'SKILL.md'), () => {
      const sync = run(cwd, 'sync', '--dry-run')
      expect(sync.code).toBe(1)

      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).toContain(syncMessage(sync))
      expect(doctor.stdout).not.toContain('rm -r')
    })
  },
)

// When a plain file or an unsearchable folder blocks a host change at the new
// destination, both the failing target line and the old copy's retirement
// warning quote sync's target failure with a period before "Then run atlas sync.".
test.skipIf(skipAccess)(
  'doctor retirement warning quotes sync failure when a plain file or locked folder blocks a host change',
  () => {
    const withFile = fixture()
    localSkill(withFile)
    success(withFile, 'init')
    success(withFile, 'skill', 'add', './review-check', '--host', 'codex')
    selectProjectHosts(withFile, ['claude'])
    mkdirSync(join(withFile, '.claude/skills'), { recursive: true })
    writeFileSync(join(withFile, '.claude/skills/review-check'), 'plain\n')

    const syncFile = run(withFile, 'sync', '--dry-run')
    expect(syncFile.code).toBe(1)
    const fileReason = `A file occupies the skill copy path ${shownPath(join(withFile, '.claude/skills/review-check'))}. Move the file aside. Then run atlas sync.`

    const doctorFile = run(withFile, 'doctor')
    expect(doctorFile.code).toBe(1)
    expect(doctorFile.stderr).toBe('')

    expect(doctorFile.stdout).not.toContain(
      'Then run atlas sync. Then run atlas sync.',
    )

    expect(syncMessage(syncFile)).toBe(fileReason)

    expect(doctorFile.stdout).toContain(
      `atlas sync stops before it moves or removes it. ${fileReason} atlas sync changes no skill`,
    )

    if (process.platform !== 'win32')
      expect(doctorFile.stdout).not.toContain('An unmanaged skill exists')

    const withLocked = fixture()
    localSkill(withLocked)
    success(withLocked, 'init')
    success(withLocked, 'skill', 'add', './review-check', '--host', 'codex')
    selectProjectHosts(withLocked, ['claude'])
    const locked = join(withLocked, '.claude/skills/review-check')
    mkdirSync(locked, { recursive: true })

    withoutAccess(locked, () => {
      const syncLocked = run(withLocked, 'sync', '--dry-run')
      expect(syncLocked.code).toBe(1)
      const lockedReason = syncMessage(syncLocked)

      const doctorLocked = run(withLocked, 'doctor')
      expect(doctorLocked.code).toBe(1)
      expect(doctorLocked.stderr).toBe('')

      const punctuated = lockedReason.endsWith('.')
        ? lockedReason
        : `${lockedReason}.`

      expect(doctorLocked.stdout).toContain(
        `atlas sync stops before it moves or removes it. ${punctuated} Then run atlas sync.`,
      )

      expect(doctorLocked.stdout).not.toContain(".atlas-skill.json'")
    })
  },
)

// Case folding compares only ASCII A-Z so non-ASCII characters such as the
// Kelvin sign (U+212A) never match ASCII letters that NTFS keeps apart.
test('sameDiskFolder folds only ASCII letters and keeps Kelvin sign apart from k', () => {
  const dir = fixture()
  const ascii = join(dir, 'review-check')
  const kelvin = join(dir, 'review-chec\u212a')
  const uppercase = join(dir, 'Review-Check')

  expect(sameDiskFolder(ascii, kelvin, () => 'kept')).toBe(false)
  expect(sameDiskFolder(ascii, uppercase, () => 'kept')).toBe(true)
})
