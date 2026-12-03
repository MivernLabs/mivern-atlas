import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { portablePath } from '../../src/files/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run } = skillsSupport

const commands = [
  ['sync'],
  ['skill', 'add', './review-check', '--host', 'claude'],
  ['skill', 'remove', 'review-check'],
  ['doctor'],
] as const

for (const args of commands) {
  test.each([
    ['an empty journal', ''],
    ['a truncated journal', '{"name":"review-check"'],
    ['a journal with the wrong shape', '{}'],
  ])(
    `atlas ${args.slice(0, 2).join(' ')} names %s and exits with 1`,
    (_, text) => {
      const cwd = fixture()
      localSkill(cwd)
      expect(run(cwd, 'init').code).toBe(0)

      expect(
        run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
      ).toBe(0)

      const folder = join(cwd, '.atlas/skill-transactions')
      const path = join(folder, '00000000-0000-4000-8000-000000000000.json')
      mkdirSync(folder, { recursive: true })
      writeFileSync(path, text)

      const result = run(cwd, ...args)
      const message = `Cannot verify skill transaction record ${portablePath(path)}. Inspect it before running Atlas.`

      expect(result.code).toBe(1)

      if (args[0] === 'doctor') {
        expect(result.stdout).toContain(
          `Recorded skill install stops atlas sync. ${message}`,
        )
      } else {
        expect(result.stderr).toContain(message)
      }

      expect(readFileSync(path, 'utf8')).toBe(text)
    },
  )
}
