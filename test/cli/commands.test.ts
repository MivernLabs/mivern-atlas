import { rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import { projects, fixture, run } from '../support/cli.ts'

afterEach(() => {
  for (const cwd of projects.splice(0))
    rmSync(cwd, { recursive: true, force: true })
})

test('supports contextual help and distinguishes usage errors', () => {
  const cwd = fixture()
  const help = run(cwd, 'add', '--help')
  expect(help.code).toBe(0)
  expect(help.stdout).toContain('atlas add <pack>')
  const missing = run(cwd, 'add')
  expect(missing.code).toBe(2)
  expect(missing.stderr).toContain('atlas add <pack>')
  expect(run(cwd, '--json').code).toBe(2)
})

test('doctor preserves structured output for broken project paths', () => {
  const cwd = fixture()
  writeFileSync(join(cwd, '.atlas'), 'not a directory')
  mkdirSync(join(cwd, 'AGENTS.md'))
  const result = run(cwd, 'doctor', '--json')
  expect(result.code).toBe(1)
  expect(result.stderr).toBe('')
  const diagnostics = JSON.parse(result.stdout)
  expect(
    diagnostics.map(({ ok, file }: { ok: boolean; file: string }) => ({
      ok,
      file,
    })),
  ).toEqual([
    { ok: false, file: '.atlas' },
    { ok: false, file: 'AGENTS.md' },
    { ok: false, file: 'CLAUDE.md' },
  ])
})
