import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../../support/index.ts'
import { targetFixture, namedSkill, syncCommand } from './helpers.ts'

const { test } = homesSupport
const { run, success } = skillsSupport

for (const scope of ['project', 'user'] as const) {
  const manifestPath = (root: string) =>
    join(scope === 'user' ? join(root, '.atlas') : root, 'atlas.skills.json')

  test(`doctor warns that sync reinstalls a missing copy in ${scope} scope`, () => {
    const { cwd, root, flags, label } = targetFixture(scope)
    const copy = '.agents/skills/review-check'
    namedSkill(cwd, 'review-check')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex', ...flags)
    renameSync(join(root, copy), join(root, 'copy-aside'))

    const doctor = run(cwd, 'doctor', ...flags)
    const dry = run(cwd, 'sync', '--dry-run', ...flags)

    expect([doctor.code, dry.code]).toEqual([0, 0])

    expect(doctor.stdout).toMatch(
      diagnosticRow(
        'warn',
        label(`${copy}/SKILL.md`),
        `Skill "review-check" is missing from ${shownPath(join(root, copy))}. ${syncCommand(scope, root)} reinstalls it there.`,
      ),
    )

    expect(dry.stdout).toContain(
      `install: ${scope === 'user' ? '~/' : ''}${copy}`,
    )

    expect(existsSync(join(root, copy))).toBe(false)

    success(cwd, 'sync', ...flags)

    expect(readFileSync(join(root, copy, 'SKILL.md'), 'utf8')).toBe(
      readFileSync(join(cwd, 'review-check/SKILL.md'), 'utf8'),
    )
  })

  test.each(['an empty', 'a non-empty'])(
    `doctor warns that sync drops the record for %s retired folder in ${scope} scope`,
    (kind) => {
      const { cwd, root, flags, label } = targetFixture(scope)
      namedSkill(cwd, 'review-check')

      success(
        cwd,
        'skill',
        'add',
        './review-check',
        '--host',
        'codex',
        '--host',
        'claude',
        ...flags,
      )

      const copy = '.claude/skills/review-check'
      const config = manifestPath(root)
      const manifest = JSON.parse(readFileSync(config, 'utf8'))
      manifest.skills['review-check'].hosts = ['codex']
      writeFileSync(config, JSON.stringify(manifest))
      renameSync(join(root, copy), join(root, 'copy-aside'))
      mkdirSync(join(root, copy))
      const notes = join(root, copy, 'notes.txt')

      if (kind === 'a non-empty') writeFileSync(notes, 'Keep these notes.\n')

      const records = join(root, '.atlas/skill-installs.json')
      const before = readFileSync(records, 'utf8')

      const doctor = run(cwd, 'doctor', ...flags)
      const dry = run(cwd, 'sync', '--dry-run', ...flags)

      expect([doctor.code, dry.code]).toEqual([0, 0])

      expect(doctor.stdout).toMatch(
        diagnosticRow(
          'warn',
          label(copy),
          `${syncCommand(scope, root)} drops the retired skill install record and leaves the unmarked folder in place.`,
        ),
      )

      expect(doctor.stdout).toContain(
        'Back up the unmarked folder before moving or deleting it.',
      )

      expect(dry.stdout + dry.stderr).toContain(
        `the retired skill install record and leave the unmarked folder at ${shownPath(join(root, copy))}`,
      )

      expect(readFileSync(records, 'utf8')).toBe(before)

      const sync = run(cwd, 'sync', ...flags)
      expect(sync.code).toBe(0)

      expect(sync.stdout + sync.stderr).toContain(
        `the retired skill install record and left the unmarked folder at ${shownPath(join(root, copy))}`,
      )

      expect(existsSync(join(root, copy))).toBe(true)
      expect(readFileSync(records, 'utf8')).not.toContain(copy)

      if (kind === 'a non-empty')
        expect(readFileSync(notes, 'utf8')).toBe('Keep these notes.\n')
    },
  )
}
