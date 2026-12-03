import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { portablePath } from '../../src/files/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run } = skillsSupport

const commands = [
  ['sync'],
  ['sync', '--dry-run'],
  ['skill', 'add', './review-check', '--host', 'claude'],
  ['skill', 'remove', 'review-check'],
  ['doctor'],
] as const

for (const args of commands) {
  test.each<[string, string | Buffer, 'install' | 'removal']>([
    ['an empty journal', '', 'install'],
    ['a truncated journal', '{"name":"review-check"', 'install'],
    ['a journal with the wrong shape', '{}', 'install'],
    [
      'a journal with invalid UTF-8 before the JSON',
      Buffer.from([0xff, 0x7b, 0x7d]),
      'install',
    ],
    ['a truncated removal journal', '{"removal":true', 'removal'],
  ])(
    `atlas ${args.slice(0, 2).join(' ')} names %s and exits with 1`,
    (_, content, kind) => {
      const cwd = fixture()
      localSkill(cwd)
      expect(run(cwd, 'init').code).toBe(0)

      expect(
        run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
      ).toBe(0)

      const folder = join(
        cwd,
        '.atlas',
        kind === 'install' ? 'skill-transactions' : 'skill-removals',
      )

      const path = join(folder, '00000000-0000-4000-8000-000000000000.json')
      mkdirSync(folder, { recursive: true })
      writeFileSync(path, content)

      const result = run(cwd, ...args)
      const message = `Cannot verify skill transaction record ${portablePath(path)}. Inspect it before running Atlas.`

      expect(result.code).toBe(1)

      if (args[0] === 'doctor') {
        expect(result.stdout).toContain(
          `Recorded skill ${kind} stops atlas sync. ${message}`,
        )
      } else {
        expect(result.stderr).toContain(message)
      }

      expect(readFileSync(path)).toEqual(Buffer.from(content))
    },
  )
}
