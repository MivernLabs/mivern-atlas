import { mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  deniedError,
  diagnosticRow,
  homesSupport,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, localSkill, run, homeFixture, instructions, interrupt } =
  skillsSupport

const skipPermissions = process.getuid?.() === 0 || process.platform === 'win32'

test.skipIf(skipPermissions)(
  'doctor reports an interrupted update when the linked host folder cannot be searched',
  () => {
    const cwd = fixture()
    const source = localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    writeFileSync(join(source, 'SKILL.md'), instructions + '\nVersion two.\n')

    interrupt(
      cwd,
      'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStaging: () => process.exit(75) })',
    )

    const base = join(cwd, '.agents/skills')
    const moved = join(cwd, 'moved-skills')
    renameSync(base, moved)
    symlinkSync(moved, base, 'dir')

    withoutAccess(moved, () => {
      const copy = join(base, 'review-check')
      const message = `Atlas cannot resolve skill path ${shownPath(copy)} (${deniedError.code}). Give Atlas access to every folder along that path, then rerun.`
      const doctor = run(cwd, 'doctor')

      for (const options of [[], ['--dry-run']]) {
        const sync = run(cwd, 'sync', ...options)
        expect(sync.code).toBe(1)
        expect(sync.stderr.trim().replace(/^\S+\s+/, '')).toBe(message)
      }

      expect(doctor.stderr).toBe('')

      expect(doctor.stdout).toContain(
        "Recorded skill install stopped before it recorded its staging folder's identity.",
      )

      expect(doctor.code).toBe(1)

      expect(doctor.stdout).toMatch(
        diagnosticRow(
          'fail',
          '.agents/skills/review-check/SKILL.md',
          message + '\n',
        ),
      )
    })
  },
)

test.skipIf(skipPermissions)(
  'doctor warns and skips an unreadable unselected SKILL.md while finishing duplicate checks',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    mkdirSync(join(home, '.atlas'))

    writeFileSync(
      join(home, '.atlas/atlas.json'),
      JSON.stringify({ schema: 1, hosts: ['cursor'], packs: {} }),
    )

    for (const folder of [
      '.agents/skills/first',
      '.claude/skills/first',
      '.claude/skills/zzz',
    ]) {
      mkdirSync(join(home, folder), { recursive: true })
      const name = folder.endsWith('/zzz') ? 'zzz' : 'first'

      writeFileSync(
        join(home, folder, 'SKILL.md'),
        instructions.replace('name: review-check', `name: ${name}`),
      )
    }

    expect(run(cwd, 'sync', ...scope).code).toBe(0)

    expect(run(cwd, 'doctor', ...scope).stdout).toContain(
      'duplicate copies of skill "first"',
    )

    const file = join(home, '.claude/skills/zzz/SKILL.md')

    withoutAccess(file, () => {
      const sync = run(cwd, 'sync', '--dry-run', ...scope)
      const doctor = run(cwd, 'doctor', ...scope)
      expect(sync.code).toBe(0)
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).not.toContain(deniedError.code)

      expect(doctor.stdout).toMatch(
        /~\/\.claude\/skills\/zzz\/SKILL\.md\s+Atlas cannot read this entry\./,
      )

      expect(doctor.stdout).toContain(
        'Atlas cannot read this entry. Doctor skipped it while scanning for duplicate skills.',
      )

      expect(doctor.stdout).toContain('duplicate copies of skill "first"')
    })
  },
)
