import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import { cliSupport } from '../support/index.ts'

const { removeFixtures, fixture, run } = cliSupport

afterEach(removeFixtures)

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

test('skill add rejects --name for a local directory or GitHub URL', () => {
  const cwd = fixture()

  for (const source of [
    './skills',
    join(cwd, 'skills'),
    'https://github.com/example/skills',
  ]) {
    const result = run(cwd, 'skill', 'add', source, '--name', 'review')
    expect(result.code).toBe(2)

    expect(result.stderr).toContain(
      '--name selects a skill from a pack. For a local directory, pass the skill folder as the source. For a GitHub URL, pass the skill folder with --path.',
    )
  }
})

test('the command list shows each form of a command on its own line', () => {
  const help = run(fixture(), '--help').stdout
  expect(help).toContain('\n  scope list\n  scope remove <path> ')
  expect(help).toContain('\n  skill remove <name> ')
  expect(help).not.toContain('| atlas')
})
