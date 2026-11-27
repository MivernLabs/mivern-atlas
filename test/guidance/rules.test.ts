import { join } from 'node:path'
import {
  readFileSync,
  writeFileSync,
  symlinkSync,
  rmSync,
  linkSync,
  mkdirSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, guidanceSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, runner } = guidanceSupport

test('renders sorted project rules before packs in manifest order without locking rules', () => {
  const cwd = fixture()
  const run = runner(cwd)
  expect(run('init').code).toBe(0)
  const rules = join(cwd, '.atlas', 'rules')
  const template = readFileSync(join(rules, 'project.md'), 'utf8')

  for (const heading of [
    '# Project rules',
    '## Sources of truth',
    '## Working commands and validation',
    '## Authority and Git',
    '## Replaced pack rules',
  ]) {
    expect(template).toContain(heading + '\n<!-- ')
  }

  writeFileSync(join(rules, 'z.md'), 'Last authored rule\n')
  writeFileSync(join(rules, 'a.md'), 'First authored rule\n')

  writeFileSync(
    join(cwd, 'atlas.json'),
    JSON.stringify({ schema: 1, packs: { react: '1.0.0', core: '1.0.0' } }),
  )

  expect(run('sync').code).toBe(0)
  const output = readFileSync(join(cwd, 'AGENTS.md'), 'utf8')

  expect(output.match(/<!-- (?:rules|pack): .* -->/g)).toEqual([
    '<!-- rules: .atlas/rules/a.md -->',
    '<!-- rules: .atlas/rules/project.md -->',
    '<!-- rules: .atlas/rules/z.md -->',
    '<!-- pack: react@1.0.0 -->',
    '<!-- pack: core@1.0.0 -->',
  ])

  const lock = readFileSync(join(cwd, 'atlas.lock.json'))
  writeFileSync(join(rules, 'a.md'), 'Revised authored rule\n')
  expect(run('doctor').code).toBe(1)
  expect(run('sync').code).toBe(0)

  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toContain(
    'Revised authored rule',
  )

  expect(readFileSync(join(cwd, 'atlas.lock.json'))).toEqual(lock)
})

test('rejects symlinked rules, symlinked rules directories and directories named as rules', () => {
  const cwd = fixture()
  const run = runner(cwd)
  expect(run('init').code).toBe(0)
  const outside = fixture()
  writeFileSync(join(outside, 'outside.md'), 'Outside the rules directory')
  const rules = join(cwd, '.atlas', 'rules')
  const invalid = join(rules, 'outside.md')
  symlinkSync(join(outside, 'outside.md'), invalid, 'file')
  expect(run('sync').stderr).toContain('Expected a regular file')
  rmSync(invalid)
  linkSync(join(outside, 'outside.md'), invalid)
  expect(run('sync').stderr).toContain('Hard links are unsupported')
  rmSync(invalid)
  mkdirSync(invalid)
  expect(run('sync').stderr).toContain('Expected a regular file')
  rmSync(rules, { recursive: true })
  symlinkSync(outside, rules, 'dir')

  expect(run('sync', '--dry-run').stderr).toContain(
    '.atlas/rules must be a real directory',
  )

  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).not.toContain(
    'Outside the rules directory',
  )
})
