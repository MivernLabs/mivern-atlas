import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { type DiagnosticJson } from '../../src/project/index.ts'
import { preview } from '../support/budget-preview.ts'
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
    "Content outside this project's Atlas sections reaches the Codex limit in apps/ui/AGENTS.override.md (32,768 bytes).",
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

test('names handwritten content that reaches the Codex limit in current and projected guidance', () => {
  const { cwd, invoke } = explainFixture()

  put(
    cwd,
    'atlas.json',
    JSON.stringify({ schema: 2, packs: {}, hosts: ['codex'] }),
  )

  expect(invoke(['init']).code).toBe(0)

  const guidance = join(cwd, 'AGENTS.md')
  const handwritten = 'é'.repeat(20_000) + '\r\n\r\n'
  const before = handwritten + readFileSync(guidance, 'utf8')

  put(cwd, 'AGENTS.md', before)
  put(cwd, '.atlas/rules/project.md', 'Updated rule.\n')

  const step =
    "Content outside this project's Atlas sections reaches the Codex limit in AGENTS.md (40,004 bytes)."

  const preview = invoke(['sync', '--dry-run'])

  expect(preview.code).toBe(0)
  expect(preview.stderr).toContain(step)
  expect(preview.stderr).not.toContain('Shorten the authored rules')
  expect(readFileSync(guidance, 'utf8')).toBe(before)

  const sync = invoke(['sync'])

  expect(sync.code).toBe(0)
  expect(sync.stderr).toContain(step)
  expect(sync.stderr).not.toContain('Shorten the authored rules')
  expect(readFileSync(guidance, 'utf8')).toStartWith(handwritten)

  const doctor = invoke(['doctor', '--json'])
  expect(doctor.code).toBe(1)
  const checks: DiagnosticJson[] = JSON.parse(doctor.stdout)

  expect(
    checks.find(({ message }) => message.startsWith('Codex guidance chain'))
      ?.next,
  ).toEqual([step])
})

test('omits pack removal steps when inherited files already reach the Codex limit', () => {
  const { cwd, home, invoke } = explainFixture()

  put(
    cwd,
    'atlas.json',
    JSON.stringify({ schema: 2, packs: {}, hosts: ['codex'] }),
  )

  expect(invoke(['init']).code).toBe(0)

  put(
    cwd,
    'catalog/review/1.0.0.md',
    '# Review\n\n## Review changes\n\nCheck changes.\n\n## A\0B\n\nCheck tests.\n',
  )

  expect(invoke(['source', 'add', 'team', './catalog']).code).toBe(0)
  expect(invoke(['add', 'team/review']).code).toBe(0)

  put(home, '.git/HEAD', 'ref: refs/heads/main\n')
  put(home, 'AGENTS.md', 'a'.repeat(33_000))

  const [budget] = preview(invoke(['sync', '--dry-run', '--json']))

  expect(budget?.largestSections.map(({ command }) => command)).toEqual(
    expect.arrayContaining([
      expect.stringContaining('atlas rules disable'),
      null,
    ]),
  )

  const step =
    "Content outside this project's Atlas sections reaches the Codex limit in ../AGENTS.md (33,000 bytes)."

  const sync = invoke(['sync'])

  expect(sync.code).toBe(0)
  expect(sync.stderr).toContain(step)
  expect(sync.stderr).not.toContain('atlas rules disable')
  expect(sync.stderr).not.toContain('atlas rules -i')

  const doctor = invoke(['doctor', '--json'])
  expect(doctor.code).toBe(1)
  const checks: DiagnosticJson[] = JSON.parse(doctor.stdout)

  expect(
    checks.find(({ message }) => message.startsWith('Codex guidance chain'))
      ?.next,
  ).toEqual([step])
})

test('reports that unmanaged file content reaches the Antigravity limit before sync', () => {
  const { cwd, invoke } = explainFixture()

  put(
    cwd,
    'atlas.json',
    JSON.stringify({ schema: 2, packs: {}, hosts: ['antigravity'] }),
  )

  expect(invoke(['init']).code).toBe(0)

  put(cwd, 'AGENTS.md', 'a'.repeat(25_001))

  const doctor = invoke(['doctor', '--json'])
  expect(doctor.code).toBe(1)
  const checks: DiagnosticJson[] = JSON.parse(doctor.stdout)
  const budget = checks.find(({ message }) => message.startsWith('Antigravity'))

  expect(budget?.next).toEqual([
    "The file's content outside the Atlas section reaches the Antigravity limit.",
  ])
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
  expect(doctor.code).toBe(0)
  const diagnostics: DiagnosticJson[] = JSON.parse(doctor.stdout)

  const budget = diagnostics.find(
    ({ file, message }) =>
      file === 'app/AGENTS.md' && message.startsWith('Antigravity'),
  )

  expect(budget).toMatchObject({
    level: 'warn',
    next: [
      expect.stringContaining('atlas rules -i --path=app'),
      'To make doctor fail on this overage, add a hosts list to atlas.json with every host you use, including antigravity. Doctor then checks budgets only for those hosts.',
    ],
  })

  const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))

  put(
    cwd,
    'atlas.json',
    JSON.stringify({ ...manifest, hosts: ['antigravity'] }),
  )

  const listed = invoke(['doctor', '--json'])
  expect(listed.code).toBe(1)
  const enforced: DiagnosticJson[] = JSON.parse(listed.stdout)

  expect(enforced.filter(({ ok }) => !ok)).toEqual([
    expect.objectContaining({
      file: 'app/AGENTS.md',
      level: 'fail',
      message: expect.stringContaining('Antigravity guidance file uses'),
      next: [expect.stringContaining('atlas rules -i --path=app')],
    }),
  ])
})
