import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  deniedError,
  homesSupport,
  shownPath,
  skillsSupport,
  withoutAccess,
  withoutAttributes,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, run } = skillsSupport

// Root reads every entry, and only macOS has readattr ACL entries.
const skipAttributes = process.platform !== 'darwin' || process.getuid?.() === 0

// Windows tests run withoutAccess with icacls.
const skipAccess = process.getuid?.() === 0

// A recorded copy whose skill moved to another host still needs its marker
// read when sync plans retirement. Doctor fails that copy's line with sync's
// message instead of skipping it with a warning.
test.skipIf(skipAttributes)(
  'doctor fails a recorded copy no longer selected for its folder when marker attributes are denied',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    const skillsPath = join(cwd, 'atlas.skills.json')
    const skills = JSON.parse(readFileSync(skillsPath, 'utf8'))
    skills.skills['review-check'].hosts = ['claude']
    writeFileSync(skillsPath, JSON.stringify(skills, null, 2) + '\n')

    const extra = join(cwd, '.agents/skills/extra')
    mkdirSync(extra, { recursive: true })
    writeFileSync(join(extra, '.atlas-skill.json'), '{}\n')

    const copy = join(cwd, '.agents/skills/review-check')
    const markerFile = join(copy, '.atlas-skill.json')

    withoutAttributes([markerFile], () => {
      const sync = run(cwd, 'sync', '--dry-run')
      expect(sync.code).toBe(1)
      expect(sync.stderr).toContain(`Atlas cannot read ${shownPath(copy)}.`)

      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(1)
      expect(doctor.stderr).toBe('')

      expect(doctor.stdout).toMatch(
        /✗ \.agents\/skills\/review-check\/\.atlas-skill\.json/,
      )

      expect(doctor.stdout).toContain(`Atlas cannot read ${shownPath(copy)}.`)

      expect(doctor.stdout).not.toContain(
        'Atlas cannot read this entry. Doctor skipped it',
      )

      expect(doctor.stdout).toContain('Skill copy "extra"')
    })
  },
)

// A copied profile has the skill lock and installed copy but no local
// skill-installs.json. Sync reads the marker to plan the target, so doctor
// fails the entry's line instead of skipping the selected folder.
test.skipIf(skipAttributes)(
  'doctor fails a selected copy without a local install record when marker attributes are denied',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    localSkill(cwd)
    expect(run(cwd, 'init', ...scope).code).toBe(0)

    const manifestPath = join(home, '.atlas/atlas.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    manifest.hosts = ['codex']
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex', ...scope)
        .code,
    ).toBe(0)

    rmSync(join(home, '.atlas/skill-installs.json'))

    const extra = join(home, '.agents/skills/extra')
    mkdirSync(extra, { recursive: true })
    writeFileSync(join(extra, '.atlas-skill.json'), '{}\n')

    const markerFile = join(
      home,
      '.agents/skills/review-check/.atlas-skill.json',
    )

    withoutAttributes([markerFile], () => {
      const sync = run(cwd, 'sync', '--dry-run', ...scope)
      expect(sync.code).toBe(1)
      expect(sync.stderr).toContain('.atlas-skill.json')

      const doctor = run(cwd, 'doctor', ...scope)
      expect(doctor.code).toBe(1)
      expect(doctor.stderr).toBe('')

      expect(doctor.stdout).toMatch(
        /✗ ~\/\.agents\/skills\/review-check\/\.atlas-skill\.json/,
      )

      expect(doctor.stdout).toContain('Skill copy "extra"')
    })
  },
)

// Removing a skill from selections while leaving its lock entry, its install
// record, or both still causes sync's guidance check to resolve the copy path.
// When the copy folder cannot be searched, doctor fails its line with sync's
// message instead of skipping it with a warning. Runs on all three platforms.
for (const kept of ['lock', 'install', 'both'] as const) {
  test.skipIf(skipAccess)(
    `doctor fails an unselected copy whose folder cannot be searched when ${kept} record remains`,
    () => {
      const cwd = fixture()
      localSkill(cwd)
      expect(run(cwd, 'init').code).toBe(0)

      expect(
        run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
      ).toBe(0)

      const skillsPath = join(cwd, 'atlas.skills.json')
      const skills = JSON.parse(readFileSync(skillsPath, 'utf8'))
      delete skills.skills['review-check']
      writeFileSync(skillsPath, JSON.stringify(skills, null, 2) + '\n')

      if (kept === 'lock') rmSync(join(cwd, '.atlas/skill-installs.json'))
      if (kept === 'install') rmSync(join(cwd, 'atlas.skills.lock.json'))

      const extra = join(cwd, '.agents/skills/extra')
      mkdirSync(extra, { recursive: true })
      writeFileSync(join(extra, '.atlas-skill.json'), '{}\n')

      const copy = join(cwd, '.agents/skills/review-check')

      withoutAccess(copy, () => {
        // On macOS and Windows, resolving a recorded leaf folder without
        // access fails sync's guidance check. On Linux, realpath needs search
        // access only on the parent folder, so sync exits 0 there.
        if (process.platform !== 'linux') {
          const sync = run(cwd, 'sync', '--dry-run')
          expect(sync.code).toBe(1)

          if (process.platform === 'darwin')
            expect(sync.stderr).toContain('Atlas cannot resolve skill path')
        }

        const doctor = run(cwd, 'doctor')
        expect(doctor.code).toBe(1)
        expect(doctor.stderr).toBe('')
        expect(doctor.stdout).not.toContain(deniedError.text)
        expect(doctor.stdout).toMatch(/✗ \.agents\/skills\/review-check\s/)
        expect(doctor.stdout).toContain('Atlas cannot resolve skill path')

        expect(doctor.stdout).toContain(
          'Give Atlas access to every folder along that path, then rerun.',
        )

        expect(doctor.stdout).toContain('Skill copy "extra"')
      })
    },
  )
}

// When a skill is no longer selected and its copy folder stays searchable,
// sync does not read its .atlas-skill.json file and exits 0. Doctor warns on
// that unreadable ownership entry and exits 0.
test.skipIf(skipAttributes)(
  'doctor warns and exits 0 for an unselected skill whose ownership file attributes are denied',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    const skillsPath = join(cwd, 'atlas.skills.json')
    const skills = JSON.parse(readFileSync(skillsPath, 'utf8'))
    delete skills.skills['review-check']
    writeFileSync(skillsPath, JSON.stringify(skills, null, 2) + '\n')

    const extra = join(cwd, '.agents/skills/extra')
    mkdirSync(extra, { recursive: true })
    writeFileSync(join(extra, '.atlas-skill.json'), '{}\n')

    const markerFile = join(
      cwd,
      '.agents/skills/review-check/.atlas-skill.json',
    )

    withoutAttributes([markerFile], () => {
      expect(run(cwd, 'sync', '--dry-run').code).toBe(0)

      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(0)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).not.toContain(deniedError.code)

      expect(doctor.stdout).toContain(
        '.agents/skills/review-check/.atlas-skill.json',
      )

      expect(doctor.stdout).toContain(
        'Atlas cannot read this entry. Doctor skipped it while scanning for leftover skill copies.',
      )

      expect(doctor.stdout).toContain('Skill copy "extra"')
    })
  },
)
