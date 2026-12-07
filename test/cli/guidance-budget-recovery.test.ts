import { afterEach, expect, test } from 'bun:test'
import { type DiagnosticJson } from '../../src/project/index.ts'
import { removeFixtures } from '../support/cli.ts'
import { explainFixture, put } from '../support/explain.ts'

afterEach(removeFixtures)

test('lists measured rules folders and leaves out the target hidden by a blank override', () => {
  const { cwd, invoke } = explainFixture()
  put(cwd, '.git/HEAD', 'ref: refs/heads/main\n')

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      packs: {},
      hosts: ['codex'],
      scopes: { apps: { packs: {} }, 'apps/ui': { packs: {} } },
    }),
  )

  put(cwd, 'apps/ui/index.ts', '')

  expect(invoke(['init']).code).toBe(0)
  put(cwd, '.atlas/rules/project.md', 'a'.repeat(33_000))
  put(cwd, '.atlas/scopes/apps/rules.md', 'App guidance.\n')
  put(cwd, '.atlas/scopes/apps/ui/rules.md', 'UI guidance.\n')
  expect(invoke(['sync']).code).toBe(0)

  expect(scopeSteps()).toEqual([
    'Shorten the authored rules in .atlas/rules/, .atlas/scopes/apps/, and .atlas/scopes/apps/ui/.',
  ])

  put(cwd, 'apps/ui/AGENTS.override.md', ' \t\n')

  expect(scopeSteps()).toEqual([
    'Shorten the authored rules in .atlas/rules/ and .atlas/scopes/apps/.',
  ])

  put(cwd, 'apps/ui/AGENTS.override.md', 'b'.repeat(32_768))

  expect(scopeSteps()).toEqual([
    'The chain reaches its limit with apps/ui/AGENTS.override.md alone.',
  ])

  function scopeSteps(): string[] | undefined {
    const doctor = invoke(['doctor', '--json'])
    expect(doctor.code).toBe(1)
    const diagnostics: DiagnosticJson[] = JSON.parse(doctor.stdout)

    return diagnostics.find(
      ({ file, level, message }) =>
        file === 'apps/ui/AGENTS.md' &&
        level === 'fail' &&
        message.startsWith('Codex guidance chain'),
    )?.next
  }
})

test('a scoped budget suggests the rules picker with the same path for an unquotable heading', () => {
  const { cwd, invoke } = explainFixture()
  expect(invoke(['init']).code).toBe(0)

  put(
    cwd,
    'catalog/review/1.0.0.md',
    '# Review\n\n## A\0B\n\n' + 'é'.repeat(12_100) + '\n',
  )

  put(cwd, 'app/index.ts', '')

  expect(invoke(['source', 'add', 'team', './catalog']).code).toBe(0)
  expect(invoke(['add', 'team/review', '--path', 'app']).code).toBe(0)

  const doctor = invoke(['doctor', '--json'])
  expect(doctor.code).toBe(1)
  const diagnostics: DiagnosticJson[] = JSON.parse(doctor.stdout)

  const budget = diagnostics.find(
    ({ file, message }) =>
      file === 'app/AGENTS.md' && message.startsWith('Antigravity'),
  )

  expect(budget?.next?.[0]).toContain('atlas rules -i --path=app')
})
