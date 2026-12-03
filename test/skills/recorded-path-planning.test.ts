import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { expect } from 'bun:test'
import {
  homesSupport,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'
import { deniedPath, unpinnedPathFixture } from '../support/unpinned-paths.ts'

const { test } = homesSupport
const { run } = skillsSupport
const skipPermissions = process.platform === 'win32' || process.getuid?.() === 0
const longDestination = `${'x'.repeat(256)}/old`
const lockFailure = 'Missing or stale lock for skill "review-check".'

function expectDoctorToNameOverlongRoute({
  cwd,
  root,
  flags,
}: ReturnType<typeof unpinnedPathFixture>): string {
  const doctor = run(cwd, 'doctor', ...flags)

  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')
  expect(doctor.stdout).toContain(lockFailure)

  expect(doctor.stdout).toContain(
    `Atlas cannot resolve skill path ${shownPath(join(root, longDestination))} (ENAMETOOLONG).`,
  )

  expect(doctor.stdout).not.toContain('ENAMETOOLONG: name too long')

  return doctor.stdout
}

for (const profile of ['project', 'personal', 'skills-only'] as const) {
  test.skipIf(process.platform === 'win32')(
    `doctor checks a second changed route beside an overlong pinned route in ${profile} scope`,
    () => {
      const fixture = unpinnedPathFixture(
        profile,
        longDestination,
        '.claude/skills/old',
        { oldHost: 'claude' },
      )

      const { root, installFile } = fixture
      const records = JSON.parse(readFileSync(installFile, 'utf8'))
      const requested = '.agents/skills/old'
      const destination = 'retired/old'

      mkdirSync(join(root, '.codex'))

      if (profile === 'personal') {
        const manifestPath = join(root, '.atlas/atlas.json')
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
        manifest.hosts = ['claude', 'codex']
        writeFileSync(manifestPath, JSON.stringify(manifest))
      }

      records.skills.old.push({ requested, destination })
      writeFileSync(installFile, JSON.stringify(records))

      expect(expectDoctorToNameOverlongRoute(fixture)).toContain(
        'retired/old/SKILL.md',
      )
    },
  )
}

test.skipIf(process.platform === 'win32')(
  'doctor checks a marked leftover copy beside an overlong pinned route',
  () => {
    const fixture = unpinnedPathFixture(
      'project',
      longDestination,
      '.claude/skills/old',
      { oldHost: 'claude' },
    )

    const { root, installFile } = fixture
    const records = JSON.parse(readFileSync(installFile, 'utf8'))
    const leftover = '.agents/skills/old'
    const copy = join(root, leftover)
    mkdirSync(dirname(copy), { recursive: true })
    renameSync(join(root, '.claude/skills/old'), copy)
    expect(existsSync(join(copy, '.atlas-skill.json'))).toBe(true)

    records.skills.old.push({
      requested: leftover,
      destination: leftover,
      adopted: true,
      identity: 'a previous copy',
    })

    writeFileSync(installFile, JSON.stringify(records))

    expect(expectDoctorToNameOverlongRoute(fixture)).toMatch(
      /\.agents\/skills\/old\s/,
    )
  },
)

test.skipIf(skipPermissions)(
  'sync and doctor name an unreadable skipped destination with every skill pinned',
  () => {
    const { cwd, root, flags } = unpinnedPathFixture(
      'skills-only',
      'held/old',
      '.agents/skills/old',
      { oldHost: 'codex', keepReviewPin: true },
    )

    const held = join(root, 'held')
    mkdirSync(join(held, 'old'), { recursive: true })

    withoutAccess(held, () => {
      const message = deniedPath(join(held, 'old'))

      for (const args of [[], ['--dry-run']]) {
        const sync = run(cwd, 'sync', ...flags, ...args)
        expect(sync.code).toBe(1)
        expect(sync.stderr).toContain(message)
        expect(sync.stderr).not.toContain('Report this error')
      }

      const doctor = run(cwd, 'doctor', ...flags)
      expect(doctor.code).toBe(1)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).toContain(message)

      expect(doctor.stdout).toContain(
        'its hosts (codex) are not active on this machine',
      )
    })
  },
)

test('a skipped destination that overlaps Atlas state stops sync before it writes guidance', () => {
  const { cwd, root, flags } = unpinnedPathFixture(
    'skills-only',
    '.atlas/skill-cache/old',
    '.agents/skills/old',
    { oldHost: 'codex' },
  )

  mkdirSync(join(root, '.atlas/skill-cache/old'))
  const ignore = join(root, '.atlas/.gitignore')
  const contents = '# keep these bytes\n'
  writeFileSync(ignore, contents)

  for (const args of [[], ['--dry-run']]) {
    const sync = run(cwd, 'sync', ...flags, ...args)
    expect(sync.code).toBe(1)

    expect(sync.stderr).toContain(
      'overlaps Atlas state. Give the host its own path.',
    )

    expect(sync.stderr).not.toContain(lockFailure)
    expect(readFileSync(ignore, 'utf8')).toBe(contents)
  }
})
