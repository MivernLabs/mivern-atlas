import { join } from 'node:path'
import {
  writeFileSync,
  rmSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  existsSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  homesSupport,
  guidanceSupport,
} from '../support/index.ts'

const { test } = homesSupport
const { fixture, runner } = guidanceSupport

test('doctor requires an active Claude import and accepts a bridge in .claude', () => {
  const cwd = fixture()
  const run = runner(cwd)
  expect(run('init').code).toBe(0)
  const bridge = join(cwd, 'CLAUDE.md')

  for (const text of [
    'Use `@AGENTS.md` in examples.\n',
    '```md\n@AGENTS.md\n```\n',
    '<!-- @AGENTS.md -->\n',
    '@AGENTS.md.bak\n',
  ]) {
    writeFileSync(bridge, text)
    expect(run('doctor').stdout).toMatch(diagnosticRow('fail', 'CLAUDE.md'))
  }

  writeFileSync(bridge, '# Claude rules\n\nUse `examples`.\n\n@AGENTS.md\n')
  expect(run('doctor').code).toBe(0)
  rmSync(bridge)
  expect(run('doctor').stdout).toMatch(diagnosticRow('fail', 'CLAUDE.md'))
  mkdirSync(join(cwd, '.claude'))
  writeFileSync(join(cwd, '.claude', 'CLAUDE.md'), '@../AGENTS.md\n')
  expect(run('doctor').code).toBe(0)
})

test('doctor warns at both host size budgets based on file bytes', () => {
  const cwd = fixture()
  const run = runner(cwd)
  expect(run('init').code).toBe(0)
  const target = join(cwd, 'AGENTS.md')
  const generated = readFileSync(target, 'utf8')

  writeFileSync(
    target,
    generated +
      'é'.repeat(Math.ceil((24500 - Buffer.byteLength(generated)) / 2)),
  )

  const smaller = run('doctor')
  expect(smaller.code).toBe(0)
  expect(smaller.stdout).toContain('24,000-byte')
  expect(smaller.stdout).not.toContain('32,768-byte')
  writeFileSync(target, generated + 'é'.repeat(17000))
  const larger = run('doctor')
  expect(larger.code).toBe(0)
  expect(larger.stdout).toContain('24,000-byte')
  expect(larger.stdout).toContain('32,768-byte')
})

test('project init refuses symlinked paths and doctor accepts a Claude link to AGENTS.md', () => {
  const cwd = fixture()
  const outside = fixture()
  const run = runner(cwd)
  writeFileSync(join(outside, 'AGENTS.md'), '# Outside\n')
  symlinkSync(join(outside, 'AGENTS.md'), join(cwd, 'AGENTS.md'))
  expect(run('init').code).toBe(1)
  expect(readFileSync(join(outside, 'AGENTS.md'), 'utf8')).toBe('# Outside\n')
  expect(existsSync(join(cwd, '.atlas/rules/project.md'))).toBe(false)
  rmSync(join(cwd, 'AGENTS.md'))
  symlinkSync(outside, join(cwd, '.claude'))
  expect(run('init').code).toBe(1)
  expect(existsSync(join(cwd, '.atlas/rules/project.md'))).toBe(false)
  expect(existsSync(join(outside, 'CLAUDE.md'))).toBe(false)
  rmSync(join(cwd, '.claude'))
  expect(run('init').code).toBe(0)
  rmSync(join(cwd, 'CLAUDE.md'))
  symlinkSync('AGENTS.md', join(cwd, 'CLAUDE.md'))
  expect(run('doctor').code).toBe(0)
})
