import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { expect } from 'bun:test'
import {
  homesSupport,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { test } = homesSupport
const { fixture, homeFixture, localSkill, run, instructions } = skillsSupport

const posixUser = process.platform !== 'win32' && process.getuid?.() !== 0

// skill remove reads the ownership file of a copy. When the system refuses
// that read, remove stops with the path and the step, and keeps the copy.
const lockedPaths = [
  ['the copy folder', (copy: string) => copy],
  ['the ownership file', (copy: string) => join(copy, '.atlas-skill.json')],
] as const

for (const [kind, locked] of lockedPaths)
  test.skipIf(!posixUser)(
    `skill remove names ${kind} when it may not read it and keeps the copy`,
    () => {
      const cwd = fixture()
      const home = homeFixture()
      const scope = ['--scope', 'user', '--home', home]
      localSkill(cwd)
      expect(run(cwd, 'init', ...scope).code).toBe(0)

      const added = run(
        cwd,
        'skill',
        'add',
        './review-check',
        '--host',
        'codex',
        ...scope,
      )

      expect(added.code).toBe(0)
      const copy = join(home, '.agents/skills/review-check')
      const path = locked(copy)

      withoutAccess(path, () => {
        const removed = run(cwd, 'skill', 'remove', 'review-check', ...scope)
        expect(removed.code).toBe(1)
        expect(removed.stderr).not.toContain('Report this error')

        expect(removed.stderr).toContain(
          `Atlas cannot read ${shownPath(path)}.`,
        )

        expect(removed.stderr).toContain(
          `Give your user read access to ${shownPath(path)}, then rerun.`,
        )
      })

      expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(instructions)
      expect(run(cwd, 'skill', 'remove', 'review-check', ...scope).code).toBe(0)
    },
  )
