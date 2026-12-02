import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  deniedError,
  homesSupport,
  skillsSupport,
  withoutAccess,
  withoutAttributes,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, interruptRemoval, localSkill, run, success } =
  skillsSupport

// Root reads every entry, and Windows tests use icacls via withoutAccess.
const skipAccess = process.getuid?.() === 0

// Root reads every entry, and only macOS has readattr ACL entries.
const skipAttributes = process.platform !== 'darwin' || process.getuid?.() === 0

function syncMessage(result: { stderr: string }): string {
  return result.stderr
    .trim()
    .split('\n', 1)[0]!
    .replace(/^\S+\s+/, '')
}

function addExtraCopy(root: string) {
  const extra = join(root, '.agents/skills/extra')
  mkdirSync(extra, { recursive: true })
  writeFileSync(join(extra, '.atlas-skill.json'), '{}\n')
}

function failingLine(stdout: string, path: string): string {
  const line = stdout
    .split('\n')
    .find((entry) => entry.includes('✗') && entry.includes(path))

  expect(line).toBeDefined()

  return line!
}

// Regression test for #138. Runs on macOS, Linux, and Windows.
test('doctor does not say sync finishes an unstarted removal record for an unselected skill', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  interruptRemoval(cwd, 'afterStaging')

  const skillsPath = join(cwd, 'atlas.skills.json')
  const skills = JSON.parse(readFileSync(skillsPath, 'utf8'))
  delete skills.skills['review-check']
  writeFileSync(skillsPath, JSON.stringify(skills, null, 2) + '\n')

  const sync = run(cwd, 'sync', '--dry-run')
  const doctor = run(cwd, 'doctor')
  expect(sync.code).toBe(0)
  expect(doctor.code).toBe(sync.code)
  expect(doctor.stderr).toBe('')

  expect(doctor.stdout).toContain(
    'drops this record and leaves the skill copy as it is.',
  )

  expect(doctor.stdout).not.toContain('to finish its recorded removal')

  expect(doctor.stdout).toContain(
    'Atlas did not delete it because it cannot show that it created it on this machine.',
  )

  expect(run(cwd, 'sync').code).toBe(0)
  expect(existsSync(join(cwd, '.agents/skills/review-check'))).toBe(true)
  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
})

// Regression test for #139 case 1. Runs on macOS, where readattr ACLs exist.
test.skipIf(skipAttributes)(
  'doctor warns and skips an unrecorded copy folder whose attributes are denied',
  () => {
    const cwd = fixture()
    success(cwd, 'init')

    const other = join(cwd, '.agents/skills/other')
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, '.atlas-skill.json'), '{}\n')
    addExtraCopy(cwd)

    withoutAttributes([other], () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(sync.code).toBe(0)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).not.toContain(deniedError.code)

      expect(doctor.stdout).toMatch(
        /\.agents\/skills\/other\s+Atlas cannot read this entry\./,
      )

      expect(doctor.stdout).toContain(
        'Atlas cannot read this entry. Doctor skipped it while scanning for leftover skill copies.',
      )

      expect(doctor.stdout).toContain('Skill copy "extra"')
    })
  },
)

// Regression test for #140. Runs on macOS, Linux, and Windows.
test('doctor fails a selected skill record that does not decode and finishes its other checks', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  addExtraCopy(cwd)

  const installsPath = join(cwd, '.atlas/skill-installs.json')
  const installs = JSON.parse(readFileSync(installsPath, 'utf8'))
  installs.skills['review-check'][0].requested = '.agents/other/review-check'
  writeFileSync(installsPath, JSON.stringify(installs, null, 2) + '\n')

  const sync = run(cwd, 'sync', '--dry-run')
  const doctor = run(cwd, 'doctor')
  expect(sync.code).toBe(1)
  expect(doctor.code).toBe(sync.code)
  expect(doctor.stderr).toBe('')

  const message = syncMessage(sync)
  expect(message).toContain('Invalid recorded path for skill "review-check"')
  expect(doctor.stdout).not.toMatch(/✗ skills\s/)

  const line = failingLine(doctor.stdout, '.agents/other/review-check')
  expect(line).toContain(message)
  expect(doctor.stdout).toContain('Skill copy "extra"')
})

// Regression test for #141 case 1. Runs on macOS, where readattr ACLs exist.
test.skipIf(skipAttributes)(
  'doctor matches sync when an installed copy ownership file denies reading attributes',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    addExtraCopy(cwd)

    const markerFile = join(
      cwd,
      '.agents/skills/review-check/.atlas-skill.json',
    )

    withoutAttributes([markerFile], () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')

      const message = syncMessage(sync)
      expect(message).toContain('Skill "review-check" did not sync.')
      expect(message).toContain('.atlas-skill.json')

      const line = failingLine(
        doctor.stdout,
        '.agents/skills/review-check/SKILL.md',
      )

      expect(line).toContain(message)
      expect(doctor.stdout).not.toContain('Atlas cannot read ')
      expect(doctor.stdout).toContain('Skill copy "extra"')
    })
  },
)

// Regression test for #141 case 2 in personal scope. Runs on macOS, Linux,
// and Windows.
test.skipIf(skipAccess)(
  'doctor names no file when a personal unsearchable copy has no record or skill cache',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    const source = localSkill(cwd)
    writeFileSync(join(source, 'README.md'), '# Review Check\n')
    success(cwd, 'init', ...scope)

    const manifestPath = join(home, '.atlas/atlas.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    manifest.hosts = ['codex']
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')

    success(cwd, 'skill', 'add', './review-check', '--host', 'codex', ...scope)
    rmSync(join(home, '.atlas/skill-installs.json'))
    rmSync(join(home, '.atlas/skill-cache'), { recursive: true, force: true })
    addExtraCopy(home)

    const copy = join(home, '.agents/skills/review-check')

    withoutAccess(copy, () => {
      const sync = run(cwd, 'sync', '--dry-run', ...scope)
      const doctor = run(cwd, 'doctor', ...scope)
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')

      const line = failingLine(doctor.stdout, '~/.agents/skills/review-check')
      expect(doctor.stdout).toContain('Skill copy "extra"')

      if (process.platform === 'win32') {
        expect(line).toContain(syncMessage(sync))
      } else {
        expect(syncMessage(sync)).toMatch(
          /review-check\/(README\.md|SKILL\.md)/,
        )

        expect(line).toContain(
          'Doctor cannot name the exact file without the skill cache.',
        )

        expect(line).not.toContain('SKILL.md')
        expect(line).not.toContain('README.md')
        expect(line).not.toContain('.atlas-skill.json')
      }
    })
  },
)

// Regression test for #141 case 2 in project scope with an agents/ folder.
// Runs on macOS, Linux, and Windows.
test.skipIf(skipAccess)(
  'doctor names no file when a project unsearchable copy has an agents folder and no cache',
  () => {
    const cwd = fixture()
    const source = localSkill(cwd)
    mkdirSync(join(source, 'agents'), { recursive: true })
    writeFileSync(join(source, 'agents/a.md'), 'Agent notes.\n')

    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    rmSync(join(cwd, '.atlas/skill-installs.json'))
    rmSync(join(cwd, '.atlas/skill-cache'), { recursive: true, force: true })

    const lockPath = join(cwd, 'atlas.skills.lock.json')
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
    delete lock.skills['review-check'].paths
    writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n')
    addExtraCopy(cwd)

    const copy = join(cwd, '.agents/skills/review-check')

    withoutAccess(copy, () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor')
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')

      const line = failingLine(doctor.stdout, '.agents/skills/review-check')
      expect(doctor.stdout).toContain('Skill copy "extra"')

      if (process.platform === 'win32') {
        expect(line).toContain(syncMessage(sync))
      } else {
        expect(syncMessage(sync)).toMatch(/review-check\/(agents|SKILL\.md)/)

        expect(line).toContain(
          'Doctor cannot name the exact file without the skill cache.',
        )

        expect(line).not.toContain('SKILL.md')
        expect(line).not.toContain('review-check/agents')
        expect(line).not.toContain('.atlas-skill.json')
      }
    })
  },
)
