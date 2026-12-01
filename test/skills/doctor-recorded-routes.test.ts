import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport, withoutAccess } from '../support/index.ts'

const { test } = homesSupport

const { fixture, localSkill, run } = skillsSupport

// Root reads every folder, and Windows tests use icacls via withoutAccess.
const skipAccess = process.getuid?.() === 0

// Windows ignores POSIX mode bits, so list-only (0444) runs only on POSIX.
const skipModeBits = process.getuid?.() === 0 || process.platform === 'win32'

// Whether this disk treats names that differ only in letter case as one entry.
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

function addCodexSkill() {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  return cwd
}

function unselectReviewCheck(cwd: string) {
  const skillsPath = join(cwd, 'atlas.skills.json')
  const skills = JSON.parse(readFileSync(skillsPath, 'utf8'))
  delete skills.skills['review-check']
  writeFileSync(skillsPath, JSON.stringify(skills, null, 2) + '\n')
}

// An unselected recorded copy inside a host skill folder or its parent that
// Atlas cannot access still fails sync's guidance route check.
for (const lockedDir of ['.agents/skills', '.agents'] as const) {
  test.skipIf(skipAccess)(
    `doctor matches sync for an unselected recorded copy when ${lockedDir} has no access`,
    () => {
      const cwd = addCodexSkill()
      unselectReviewCheck(cwd)

      withoutAccess(join(cwd, lockedDir), () => {
        const sync = run(cwd, 'sync', '--dry-run')
        const doctor = run(cwd, 'doctor')
        expect(sync.code).toBe(1)
        expect(doctor.code).toBe(sync.code)
        expect(doctor.stderr).toBe('')

        const message = syncMessage(sync)
        expect(message).not.toBe('')
        expect(doctor.stdout).toMatch(/✗ \.agents\/skills\/review-check\s/)
        expect(doctor.stdout).toContain(message)
      })
    },
  )
}

// List-only mode (0444) on .agents/skills cannot be searched on POSIX, so
// sync's guidance route check fails and doctor prints its message.
test.skipIf(skipModeBits)(
  'doctor matches sync for an unselected recorded copy when .agents/skills is list-only',
  () => {
    const cwd = addCodexSkill()
    unselectReviewCheck(cwd)

    const skillsDir = join(cwd, '.agents/skills')
    chmodSync(skillsDir, 0o444)

    try {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')

      const message = syncMessage(sync)
      expect(message).not.toBe('')
      expect(doctor.stdout).toMatch(/✗ \.agents\/skills\/review-check\s/)
      expect(doctor.stdout).toContain(message)
    } finally {
      chmodSync(skillsDir, 0o755)
    }
  },
)

// On a case-insensitive disk, renaming the copy to another letter case still
// collides with the recorded lowercase path during sync's route resolution.
// Skipped on case-sensitive disks where Review-Check is a separate folder
// from the recorded review-check path.
test.skipIf(!ignoresCase || skipAccess)(
  'doctor matches sync when an unselected recorded copy is renamed in letter case and locked',
  () => {
    const cwd = addCodexSkill()
    unselectReviewCheck(cwd)

    const original = join(cwd, '.agents/skills/review-check')
    const staged = join(cwd, '.agents/skills/review-check-tmp')
    const renamed = join(cwd, '.agents/skills/Review-Check')
    renameSync(original, staged)
    renameSync(staged, renamed)

    withoutAccess(renamed, () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')

      if (sync.code === 1) {
        const message = syncMessage(sync)
        expect(message).not.toBe('')
        expect(doctor.stdout).toMatch(/✗ \.agents\/skills\/review-check\s/)
        expect(doctor.stdout).toContain(message)
      }
    })
  },
)

// Replacing an unselected recorded copy with a link into an unsearchable
// folder fails sync's guidance route resolution, and doctor reports sync's
// message even though the leftover scan skips symlinks.
test.skipIf(skipAccess)(
  'doctor matches sync when an unselected recorded copy is a link into a locked folder',
  () => {
    const cwd = addCodexSkill()
    unselectReviewCheck(cwd)

    const copy = join(cwd, '.agents/skills/review-check')
    rmSync(copy, { recursive: true, force: true })

    const locked = join(cwd, 'locked')
    const inner = join(locked, 'inner')
    mkdirSync(inner, { recursive: true })
    symlinkSync(inner, copy, 'dir')

    withoutAccess(locked, () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')

      const message = syncMessage(sync)
      expect(message).not.toBe('')
      expect(doctor.stdout).toMatch(/✗ \.agents\/skills\/review-check\s/)
      expect(doctor.stdout).toContain(message)
    })
  },
)

// An unselected skill whose install record does not decode fails sync's
// guidance check, so doctor fails with sync's decode error instead of
// dropping it.
test('doctor matches sync when an unselected install record does not decode', () => {
  const cwd = addCodexSkill()
  unselectReviewCheck(cwd)

  const installsPath = join(cwd, '.atlas/skill-installs.json')
  const installs = JSON.parse(readFileSync(installsPath, 'utf8'))

  installs.skills['review-check'] = [
    {
      requested: '.agents/other/review-check',
      destination: '.agents/other/review-check',
    },
  ]

  writeFileSync(installsPath, JSON.stringify(installs, null, 2) + '\n')

  const sync = run(cwd, 'sync', '--dry-run')
  const doctor = run(cwd, 'doctor')
  expect(sync.code).toBe(1)
  expect(doctor.code).toBe(sync.code)
  expect(doctor.stderr).toBe('')

  const message = syncMessage(sync)
  expect(message).toContain('Invalid recorded path for skill "review-check"')
  expect(doctor.stdout).toMatch(/✗ \.agents\/other\/review-check\s/)
  expect(doctor.stdout).toContain(message)
})

// A selected skill copy with no recorded route in installs or lock fails
// sync during install planning. Doctor prints sync's own message rather than
// a route resolution error.
test.skipIf(skipAccess)(
  'doctor matches sync for an unsearchable selected copy with no recorded route',
  () => {
    const cwd = addCodexSkill()
    rmSync(join(cwd, '.atlas/skill-installs.json'))

    const lockPath = join(cwd, 'atlas.skills.lock.json')
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
    delete lock.skills['review-check'].paths
    writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n')

    const copy = join(cwd, '.agents/skills/review-check')

    withoutAccess(copy, () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')

      const message = syncMessage(sync)
      expect(message).not.toBe('')
      expect(doctor.stdout).toMatch(/✗ \.agents\/skills\/review-check\s/)
      expect(doctor.stdout).toContain(message)
    })
  },
)

// A changed-route warning for a deselected host must not suppress the
// recorded-route pass when the replaced link leads into a locked folder.
test.skipIf(skipAccess)(
  'doctor matches sync when a deselected host copy is replaced with a link into a locked folder',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(
        cwd,
        'skill',
        'add',
        './review-check',
        '--host',
        'codex',
        '--host',
        'claude',
      ).code,
    ).toBe(0)

    const skillsPath = join(cwd, 'atlas.skills.json')
    const skills = JSON.parse(readFileSync(skillsPath, 'utf8'))
    skills.skills['review-check'].hosts = ['claude']
    writeFileSync(skillsPath, JSON.stringify(skills, null, 2) + '\n')

    const copy = join(cwd, '.agents/skills/review-check')
    rmSync(copy, { recursive: true, force: true })

    const locked = join(cwd, 'locked')
    const inner = join(locked, 'inner')
    mkdirSync(inner, { recursive: true })
    symlinkSync(inner, copy, 'dir')

    withoutAccess(locked, () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')

      const message = syncMessage(sync)
      expect(message).not.toBe('')
      expect(doctor.stdout).toMatch(/✗ \.agents\/skills\/review-check\s/)
      expect(doctor.stdout).toContain(message)
    })
  },
)

// A selected copy inside an unsearchable host skill folder fails its own
// line with sync's message rather than a reconciliation-changed error.
test.skipIf(skipAccess)(
  'doctor matches sync for a selected copy inside an unsearchable host folder',
  () => {
    const cwd = addCodexSkill()

    withoutAccess(join(cwd, '.agents/skills'), () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')

      const message = syncMessage(sync)
      expect(message).not.toBe('')

      expect(doctor.stdout).toMatch(
        /✗ \.agents\/skills\/review-check\/SKILL\.md/,
      )

      expect(doctor.stdout).toContain(message)
    })
  },
)

// A selected copy with no recorded route checks the pinned skill's cached
// files in bundle order before the ownership file, so a file that sorts
// before SKILL.md produces sync's exact message.
test.skipIf(skipAccess)(
  'doctor matches sync file order for an unsearchable selected copy with no recorded route',
  () => {
    const cwd = fixture()
    const source = localSkill(cwd)
    writeFileSync(join(source, 'README.md'), '# Review Check\n')
    mkdirSync(join(source, 'agents'), { recursive: true })
    writeFileSync(join(source, 'agents/a.md'), 'Agent notes.\n')

    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    rmSync(join(cwd, '.atlas/skill-installs.json'))

    const lockPath = join(cwd, 'atlas.skills.lock.json')
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
    delete lock.skills['review-check'].paths
    writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n')

    const copy = join(cwd, '.agents/skills/review-check')

    withoutAccess(copy, () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')

      const message = syncMessage(sync)
      expect(message).not.toBe('')

      if (process.platform !== 'win32') expect(message).toContain('README.md')

      expect(doctor.stdout).toMatch(/✗ \.agents\/skills\/review-check\s/)
      expect(doctor.stdout).toContain(message)
    })
  },
)
