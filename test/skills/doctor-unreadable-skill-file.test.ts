import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { markerText } from '../../src/skills/ownership.ts'
import { collectLocal, digest } from '../../src/skills/resources.ts'
import {
  deniedError,
  folderDeleteCommand,
  homesSupport,
  skillsSupport,
  withoutAccess,
  withoutAttributes,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, instructions, localSkill, run, success } = skillsSupport

// Root reads every file, and Windows tests use icacls via withoutAccess.
const skipAccess = process.getuid?.() === 0

// Root reads every entry, and only macOS has readattr ACL entries.
const skipAttributes = process.platform !== 'darwin' || process.getuid?.() === 0

function syncMessage(result: { stderr: string }): string {
  return result.stderr
    .trim()
    .split('\n', 1)[0]!
    .replace(/^\S+\s+/, '')
}

function addOtherChecks(cwd: string) {
  const extra = join(cwd, '.agents/skills/extra')
  mkdirSync(extra, { recursive: true })
  writeFileSync(join(extra, '.atlas-skill.json'), '{}\n')

  for (const dir of ['.agents/skills/first', '.claude/skills/first']) {
    mkdirSync(join(cwd, dir), { recursive: true })

    writeFileSync(
      join(cwd, dir, 'SKILL.md'),
      instructions.replace('name: review-check', 'name: first'),
    )
  }
}

function failingLines(stdout: string, path: string): string[] {
  return stdout
    .split('\n')
    .filter((entry) => entry.includes('✗') && entry.includes(path))
}

// An unselected copy whose SKILL.md cannot be read does not fail sync.
// Doctor warns on that entry, skips it, and finishes its other checks.
test.skipIf(skipAccess)(
  'doctor warns and skips an unreadable unselected SKILL.md and finishes its other checks',
  () => {
    const cwd = fixture()
    success(cwd, 'init')
    addOtherChecks(cwd)

    const other = join(cwd, '.agents/skills/other')
    mkdirSync(other, { recursive: true })

    const skillFile = join(other, 'SKILL.md')

    writeFileSync(
      skillFile,
      instructions.replace('name: review-check', 'name: other'),
    )

    const sha256 = digest(collectLocal(other))

    writeFileSync(
      join(other, '.atlas-skill.json'),
      markerText({ source: './other', sha256 }),
    )

    withoutAccess(skillFile, () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(sync.code).toBe(0)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).not.toContain(deniedError.code)

      expect(doctor.stdout).toMatch(
        /\.agents\/skills\/other\/SKILL\.md\s+Atlas cannot read this entry\./,
      )

      expect(doctor.stdout).toContain(
        'Atlas cannot read this entry. Doctor skipped it while scanning for duplicate skills.',
      )

      expect(doctor.stdout).toContain(
        'Atlas cannot verify what the copy holds and gives no delete command.',
      )

      expect(doctor.stdout).not.toContain(folderDeleteCommand(other))
      expect(doctor.stdout).toContain('Skill copy "extra"')
      expect(doctor.stdout).toContain('duplicate copies of skill "first"')
    })
  },
)

// On macOS, denying readattr on an unselected SKILL.md also leaves sync
// passing, so doctor warns on that entry and finishes its other checks.
test.skipIf(skipAttributes)(
  'doctor warns and skips an unselected SKILL.md whose attributes are denied',
  () => {
    const cwd = fixture()
    success(cwd, 'init')
    addOtherChecks(cwd)

    const other = join(cwd, '.agents/skills/other')
    mkdirSync(other, { recursive: true })

    const skillFile = join(other, 'SKILL.md')

    writeFileSync(
      skillFile,
      instructions.replace('name: review-check', 'name: other'),
    )

    withoutAttributes([skillFile], () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(sync.code).toBe(0)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).not.toContain(deniedError.code)

      expect(doctor.stdout).toContain(
        'Atlas cannot read this entry. Doctor skipped it while scanning for duplicate skills.',
      )

      expect(doctor.stdout).toContain('Skill copy "extra"')
      expect(doctor.stdout).toContain('duplicate copies of skill "first"')
    })
  },
)

// When an installed recorded copy has an unreadable SKILL.md, sync fails on
// that file. Doctor fails only that entry's line with sync's exact message
// and finishes its other checks.
test.skipIf(skipAccess)(
  'doctor matches sync for an installed copy with an unreadable SKILL.md',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    addOtherChecks(cwd)

    const skillFile = join(cwd, '.agents/skills/review-check/SKILL.md')

    withoutAccess(skillFile, () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')

      const message = syncMessage(sync)
      expect(message).toContain('Skill "review-check" did not sync.')
      expect(message).toContain('SKILL.md')
      expect(doctor.stdout).not.toMatch(/✗ skills\s/)

      const lines = failingLines(
        doctor.stdout,
        '.agents/skills/review-check/SKILL.md',
      )

      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain(message)
      expect(doctor.stdout).toContain('Skill copy "extra"')
    })
  },
)

// On macOS, denying readattr on an installed copy's SKILL.md fails sync in
// skillDestination, and doctor matches sync on that entry's line.
test.skipIf(skipAttributes)(
  'doctor matches sync when an installed copy SKILL.md denies reading attributes',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    addOtherChecks(cwd)

    const skillFile = join(cwd, '.agents/skills/review-check/SKILL.md')

    withoutAttributes([skillFile], () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')

      const message = syncMessage(sync)
      expect(message).toContain('Skill "review-check" did not sync.')
      expect(message).toContain('SKILL.md')
      expect(doctor.stdout).not.toMatch(/✗ skills\s/)

      const lines = failingLines(
        doctor.stdout,
        '.agents/skills/review-check/SKILL.md',
      )

      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain(message)
      expect(doctor.stdout).toContain('Skill copy "extra"')
    })
  },
)

// When a selected copy has no recorded route and its SKILL.md cannot be read,
// the duplicate scan fails only that entry's line with sync's exact message.
test.skipIf(skipAccess)(
  'doctor matches sync for an unrecorded selected copy with an unreadable SKILL.md',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    addOtherChecks(cwd)

    rmSync(join(cwd, '.atlas/skill-installs.json'))

    const lockPath = join(cwd, 'atlas.skills.lock.json')
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
    delete lock.skills['review-check'].paths
    writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n')

    const skillFile = join(cwd, '.agents/skills/review-check/SKILL.md')

    withoutAccess(skillFile, () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')

      const message = syncMessage(sync)
      expect(message).toContain('Skill "review-check" did not sync.')
      expect(message).toContain('SKILL.md')
      expect(doctor.stdout).not.toMatch(/✗ skills\s/)

      const lines = failingLines(
        doctor.stdout,
        '.agents/skills/review-check/SKILL.md',
      )

      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain(message)
      expect(doctor.stdout).toContain('Skill copy "extra"')
    })
  },
)

// When a recorded copy moves to another host, sync reads its SKILL.md while
// planning retirement. Doctor matches sync's message on that entry's line.
test.skipIf(skipAccess)(
  'doctor matches sync for a retired recorded copy with an unreadable SKILL.md',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    addOtherChecks(cwd)

    const skillsPath = join(cwd, 'atlas.skills.json')
    const skills = JSON.parse(readFileSync(skillsPath, 'utf8'))
    skills.skills['review-check'].hosts = ['claude']
    writeFileSync(skillsPath, JSON.stringify(skills, null, 2) + '\n')

    const skillFile = join(cwd, '.agents/skills/review-check/SKILL.md')

    withoutAccess(skillFile, () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')

      const message = syncMessage(sync)
      expect(message).toContain('Skill "review-check" did not sync.')
      expect(message).toContain('SKILL.md')
      expect(doctor.stdout).not.toMatch(/✗ skills\s/)

      const lines = failingLines(
        doctor.stdout,
        '.agents/skills/review-check/SKILL.md',
      )

      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain(message)
      expect(doctor.stdout).toContain('Skill copy "extra"')
    })
  },
)
