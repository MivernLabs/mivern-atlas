import { rmSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import { terminalSymbols } from '../../../src/terminal/index.ts'
import { diagnosticRow, scopesSupport } from '../../support/index.ts'

const { removeFixtures, fixture, put, success, read, run } = scopesSupport

afterEach(removeFixtures)

test('doctor warns about file and chain sizes and overlapping packs and fails for a missing scope', () => {
  const cwd = fixture()

  put(
    cwd,
    'atlas.json',
    '{"schema":1,"packs":{"react":"1.0.0"},"scopes":{"apps":{"packs":{"react":"1.0.0"}},"apps/ui":{"packs":{"react":"1.0.0"}}}}\n',
  )

  mkdirSync(join(cwd, '.git'))
  put(cwd, 'AGENTS.md', 'b'.repeat(16000) + '\n')
  put(cwd, 'apps/AGENTS.md', 'a'.repeat(16000) + '\n')
  mkdirSync(join(cwd, 'apps/ui'))
  success(cwd, 'sync')
  const report = success(cwd, 'doctor')

  expect(report).toMatch(
    diagnosticRow(
      'warn',
      'apps/AGENTS.md',
      'Codex guidance chain (AGENTS.md + apps/AGENTS.md)',
    ),
  )

  expect(report).toMatch(
    diagnosticRow(
      'warn',
      'apps/ui/AGENTS.md',
      'Codex guidance chain (AGENTS.md + apps/AGENTS.md + apps/ui/AGENTS.md)',
    ),
  )

  expect(report).not.toContain('24,000-byte per-file limit')

  expect(report).toMatch(
    diagnosticRow(
      'warn',
      'apps',
      'Pack react is selected at the root and in scope apps.',
    ),
  )

  expect(report).toMatch(
    diagnosticRow(
      'warn',
      'apps/ui',
      'Pack react is selected in nested scopes apps and apps/ui.',
    ),
  )

  put(
    cwd,
    'apps/ui/AGENTS.md',
    read(cwd, 'apps/ui/AGENTS.md') + 'é'.repeat(16385),
  )

  const larger = success(cwd, 'doctor')

  expect(larger).toMatch(
    / {2}! apps\/ui\/AGENTS\.md {2,}\d+ bytes exceeds Antigravity's 24,000-byte per-file limit/,
  )

  expect(larger).toMatch(
    / {2}! apps\/ui\/AGENTS\.md {2,}Codex guidance chain .* exceeds the 32,768-byte default budget/,
  )

  rmSync(join(cwd, 'apps/ui'), { recursive: true })
  const missing = run(cwd, 'doctor')
  expect(missing.code).toBe(1)

  expect(missing.stdout).toMatch(
    diagnosticRow(
      'fail',
      'apps/ui',
      'Scope directory "apps/ui" does not exist',
    ),
  )

  expect(missing.stdout).toMatch(
    diagnosticRow(
      'ok',
      'apps/AGENTS.md',
      'Generated guidance matches the rules and pins.',
    ),
  )

  success(cwd, 'scope', 'remove', 'apps/ui')
  success(cwd, 'doctor')
})

test('rejects scope paths in registry skill directories and reports case-only duplicates', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":1,"packs":{}}\n')

  for (const route of [
    '.kiro/skills',
    '.gemini/config/skills',
    '.cline/skills',
    '.config/opencode/skills',
    '.github/skills',
  ]) {
    const directory = join(route, 'sample')
    put(cwd, join(directory, 'SKILL.md'), '# Keep this skill\n')

    expect(run(cwd, 'add', 'core', '--path', directory).stderr).toContain(
      'outside host skill directories',
    )

    expect(existsSync(join(cwd, directory, 'AGENTS.md'))).toBe(false)
  }

  mkdirSync(join(cwd, 'Frontend'))
  success(cwd, 'add', 'core', '--path', 'Frontend')

  expect(run(cwd, 'add', 'core', '--path', 'frontend').stderr).toContain(
    'differs only in case from "Frontend"',
  )
})

test('doctor uses and names only the active Codex file at each chain level', () => {
  const cwd = fixture()
  mkdirSync(join(cwd, '.git'))

  put(
    cwd,
    'atlas.json',
    '{"schema":1,"packs":{},"scopes":{"apps/ui":{"packs":{}}}}\n',
  )

  mkdirSync(join(cwd, 'apps/ui'), { recursive: true })
  put(cwd, 'AGENTS.md', 'a'.repeat(19000) + '\n')
  put(cwd, 'AGENTS.override.md', 'root override\n')
  put(cwd, 'apps/AGENTS.md', 'unused')
  put(cwd, 'apps/AGENTS.override.md', 'b'.repeat(32768) + '\n')
  put(cwd, 'apps/ui/AGENTS.override.md', '')
  success(cwd, 'sync')
  const report = success(cwd, 'doctor')

  expect(report).toContain(
    'Codex guidance chain (AGENTS.override.md + apps/AGENTS.override.md + apps/ui/AGENTS.override.md)',
  )

  expect(report).toContain(
    'Codex reads this blank override and skips the Atlas file apps/ui/AGENTS.md.',
  )

  put(cwd, 'apps/ui/AGENTS.override.md', '\n \t')

  expect(success(cwd, 'doctor')).toContain(
    'Codex reads this blank override and skips the Atlas file apps/ui/AGENTS.md.',
  )
})

test('doctor fails on managed output left by a scope that atlas.json no longer selects', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')
  mkdirSync(join(cwd, 'web'))
  success(cwd, 'add', 'react', '--path', 'web')
  expect(run(cwd, 'doctor').code).toBe(0)
  // An older Atlas or a manual edit can drop the scope and leave its output.
  put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')
  success(cwd, 'sync')
  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'fail',
      'web/AGENTS.md',
      'Managed guidance remains for scope "web", which atlas.json no longer selects. Run atlas scope remove web to delete it.',
    ),
  )

  expect(success(cwd, 'scope', 'remove', 'web')).toContain(
    `Removed leftover output of scope web and synced guidance.\n${terminalSymbols().ok} Deleted web/AGENTS.md.\n${terminalSymbols().ok} Deleted web/CLAUDE.md.`,
  )

  expect(run(cwd, 'doctor').code).toBe(0)

  expect(run(cwd, 'scope', 'remove', 'web').stderr).toContain(
    'Unknown scope "web"',
  )
})

test('a blank Codex override leaves the legacy link warning and marker failure intact', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')
  success(cwd, 'sync')
  const generated = read(cwd, 'AGENTS.md')

  put(
    cwd,
    'AGENTS.md',
    'Read [Atlas guidance](.atlas/AGENTS.md).\n\n' +
      generated.replace('<!-- atlas:end -->', ''),
  )

  const before = run(cwd, 'doctor')
  put(cwd, 'AGENTS.override.md', '')
  const after = run(cwd, 'doctor')

  expect(after.code).toBe(1)
  expect(after.stdout).toBe(before.stdout)
  expect(after.stdout).toContain('Remove the old link to .atlas/AGENTS.md.')

  expect(after.stdout).toContain(
    'Duplicate or unbalanced Atlas section markers',
  )
})
