import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  homesSupport,
  shownPath,
  skillsSupport,
  withoutAttributes,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, run } = skillsSupport

// Root reads every entry, and only macOS has readattr ACL entries.
const skipAttributes = process.platform !== 'darwin' || process.getuid?.() === 0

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
