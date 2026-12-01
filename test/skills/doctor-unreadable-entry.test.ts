import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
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

const { fixture, homeFixture, localSkill, run, instructions } = skillsSupport

// Root reads every folder, and Windows ignores mode bits.
const skipPermissions = process.getuid?.() === 0 || process.platform === 'win32'

// Root reads every entry, and only macOS has readattr ACL entries.
const skipAttributes = process.platform !== 'darwin' || process.getuid?.() === 0

// Windows tests run withoutAccess with icacls, which requires USERNAME.
const skipAccess = process.getuid?.() === 0

// A project with Codex selected, an unselected leftover copy "extra", and a
// folder "other" holding a marker file.
function projectWithOther(options: { withSkillFile?: boolean } = {}) {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)

  const skills = join(cwd, '.agents/skills')
  const other = join(skills, 'other')
  mkdirSync(other, { recursive: true })
  writeFileSync(join(other, '.atlas-skill.json'), '{}\n')

  if (options.withSkillFile) {
    writeFileSync(
      join(other, 'SKILL.md'),
      instructions.replace('name: review-check', 'name: other'),
    )
  }

  const extra = join(skills, 'extra')
  mkdirSync(extra, { recursive: true })
  writeFileSync(join(extra, '.atlas-skill.json'), '{}\n')

  return { cwd, other }
}

// Regression test for #127. Runs on macOS, Linux, and Windows.
test.skipIf(skipAccess)(
  'doctor skips an unsearchable subfolder in a host skill folder and finishes its other checks',
  () => {
    const { cwd, other } = projectWithOther({ withSkillFile: true })

    // Add a duplicate skill across two host folders so we also confirm the
    // duplicate scan finishes after skipping "other".
    for (const dir of ['.agents/skills/first', '.claude/skills/first']) {
      mkdirSync(join(cwd, dir), { recursive: true })

      writeFileSync(
        join(cwd, dir, 'SKILL.md'),
        instructions.replace('name: review-check', 'name: first'),
      )
    }

    withoutAccess(other, () => {
      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(0)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).not.toContain(deniedError.code)
      expect(doctor.stdout).toContain('.agents/skills/other')

      const skipped =
        'Atlas cannot list or search this folder. Doctor skipped it while scanning for leftover skill copies and duplicate skills.'

      expect(doctor.stdout.split(skipped)).toHaveLength(2)
      expect(doctor.stdout).toContain('Skill copy "extra"')
      expect(doctor.stdout).toContain('duplicate copies of skill "first"')
    })
  },
)

// Exact #127 layout where "other" holds only .atlas-skill.json. Runs on all
// three platforms. On Windows, lstat of a missing SKILL.md returns ENOENT
// because users hold bypass-traverse privilege, so only the leftover scan
// hits EPERM there.
test.skipIf(skipAccess)(
  'doctor skips an unsearchable subfolder holding only a marker file',
  () => {
    const { cwd, other } = projectWithOther()

    withoutAccess(other, () => {
      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(0)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).not.toContain(deniedError.code)
      expect(doctor.stdout).toContain('.agents/skills/other')

      const expected =
        process.platform === 'win32'
          ? 'Atlas cannot list or search this folder. Doctor skipped it while scanning for leftover skill copies.'
          : 'Atlas cannot list or search this folder. Doctor skipped it while scanning for leftover skill copies and duplicate skills.'

      expect(doctor.stdout.split(expected)).toHaveLength(2)
      expect(doctor.stdout).toContain('Skill copy "extra"')
    })
  },
)

test.skipIf(skipPermissions)(
  'doctor skips a subfolder it may list but not search',
  () => {
    const { cwd, other } = projectWithOther()
    chmodSync(other, 0o444)

    try {
      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(0)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).not.toContain(deniedError.code)
      expect(doctor.stdout).toContain('.agents/skills/other')

      const skipped =
        'Atlas cannot list or search this folder. Doctor skipped it while scanning for leftover skill copies and duplicate skills.'

      expect(doctor.stdout.split(skipped)).toHaveLength(2)
      expect(doctor.stdout).toContain('Skill copy "extra"')
    } finally {
      chmodSync(other, 0o755)
    }
  },
)

// Two personal host folders that reach the same unsearchable subfolder
// produce one warning.
test.skipIf(skipPermissions)(
  'doctor names an unsearchable subfolder once across linked personal host folders',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    mkdirSync(join(home, '.atlas'))

    writeFileSync(
      join(home, '.atlas/atlas.json'),
      JSON.stringify({ schema: 1, hosts: ['claude'], packs: {} }),
    )

    expect(run(cwd, 'sync', ...scope).code).toBe(0)

    const agents = join(home, '.agents/skills')
    const other = join(agents, 'other')
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, '.atlas-skill.json'), '{}\n')

    mkdirSync(join(home, '.claude'), { recursive: true })
    symlinkSync(agents, join(home, '.claude/skills'), 'dir')

    withoutAccess(other, () => {
      const doctor = run(cwd, 'doctor', ...scope)
      expect(doctor.code).toBe(0)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).not.toContain(deniedError.code)
      expect(doctor.stdout).toContain('~/.agents/skills/other')

      const skipped =
        'Atlas cannot list or search this folder. Doctor skipped it while scanning for leftover skill copies and duplicate skills.'

      expect(doctor.stdout.split(skipped)).toHaveLength(2)
    })
  },
)

// A selected skill copy whose folder Atlas cannot search fails its own line
// with sync's message, and doctor finishes its other checks without claiming
// it skipped the copy in the leftover scan. Runs on macOS, Linux, and Windows.
test.skipIf(skipAccess)(
  'doctor fails the line of a recorded copy whose own folder cannot be searched',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    const extra = join(cwd, '.agents/skills/extra')
    mkdirSync(extra, { recursive: true })
    writeFileSync(join(extra, '.atlas-skill.json'), '{}\n')

    const copy = join(cwd, '.agents/skills/review-check')

    withoutAccess(copy, () => {
      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(1)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).not.toContain(deniedError.text)

      expect(doctor.stdout).toMatch(
        /✗ \.agents\/skills\/review-check\/SKILL\.md/,
      )

      if (process.platform === 'win32') {
        expect(doctor.stdout).toMatch(
          /Atlas cannot resolve skill path|changed during reconciliation/,
        )
      } else {
        expect(doctor.stdout).toContain('Atlas cannot resolve skill path')

        expect(doctor.stdout).toContain(
          'Give Atlas access to every folder along that path, then rerun.',
        )
      }

      const skipped =
        'Atlas cannot list or search this folder. Doctor skipped it while scanning for duplicate skills.'

      expect(doctor.stdout.split(skipped)).toHaveLength(2)
      expect(doctor.stdout).toContain('Skill copy "extra"')
      expect(run(cwd, 'sync').code).toBe(1)
    })
  },
)

// When the subfolder is searchable and only its marker file denies reading
// attributes, doctor names the marker entry and finishes its other checks.
test.skipIf(skipAttributes)(
  'doctor skips a marker entry whose attributes it cannot read and finishes its other checks',
  () => {
    const { cwd, other } = projectWithOther()
    const markerFile = join(other, '.atlas-skill.json')

    withoutAttributes([markerFile], () => {
      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(0)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).not.toContain(deniedError.code)
      expect(doctor.stdout).toContain('.agents/skills/other/.atlas-skill.json')

      const skipped =
        'Atlas cannot read this entry. Doctor skipped it while scanning for leftover skill copies.'

      expect(doctor.stdout.split(skipped)).toHaveLength(2)
      expect(doctor.stdout).toContain('Skill copy "extra"')
    })
  },
)
