import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { type DiagnosticJson } from '../../src/project/index.ts'
import { preview } from '../support/budget-preview.ts'
import { removeFixtures } from '../support/cli.ts'
import { explainFixture, put } from '../support/explain.ts'

afterEach(removeFixtures)

test('sync writes guidance and doctor fails only budgets that are over the limit', () => {
  const { cwd, invoke } = explainFixture()
  expect(invoke(['init']).code).toBe(0)

  put(
    cwd,
    'atlas.json',
    JSON.stringify({ schema: 2, packs: {}, hosts: ['codex', 'antigravity'] }),
  )

  put(cwd, '.atlas/rules/project.md', 'Small guidance.\n')

  const small = invoke(['sync'])
  expect(small.code).toBe(0)
  expect(small.stderr).not.toContain('guidance chain uses')
  expect(small.stderr).not.toContain('guidance file uses')

  const under = invoke(['doctor', '--json'])
  expect(under.code).toBe(0)
  const passed: DiagnosticJson[] = JSON.parse(under.stdout)

  expect(passed.filter(({ message }) => message.includes(' bytes'))).toEqual([
    expect.objectContaining({
      level: 'ok',
      message: expect.stringContaining('of 32,768 bytes (default)'),
    }),
    expect.objectContaining({
      level: 'ok',
      message: expect.stringContaining('of 24,000 bytes'),
    }),
  ])

  const text = '# Large authored rule\n\n' + 'é'.repeat(12_100) + '\n'
  put(cwd, '.atlas/rules/project.md', text)
  const saved = invoke(['sync'])
  expect(saved.code).toBe(0)
  expect(saved.stderr).toContain('Antigravity guidance file')
  expect(saved.stderr).not.toContain('Codex guidance chain uses')
  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toContain(text.trim())

  const antigravity = invoke(['doctor', '--json'])
  expect(antigravity.code).toBe(1)
  const checks: DiagnosticJson[] = JSON.parse(antigravity.stdout)

  expect(checks.filter(({ level }) => level === 'fail')).toEqual([
    expect.objectContaining({
      file: 'AGENTS.md',
      message: expect.stringContaining('of 24,000 bytes and exceeds the limit'),
      next: ['Shorten the authored rules in .atlas/rules/.'],
    }),
  ])

  put(cwd, '.atlas/rules/project.md', 'é'.repeat(17_000) + '\n')
  expect(invoke(['sync']).code).toBe(0)
  const large = invoke(['doctor', '--json'])
  expect(large.code).toBe(1)
  const rejected: DiagnosticJson[] = JSON.parse(large.stdout)

  expect(rejected.filter(({ level }) => level === 'fail')).toEqual([
    expect.objectContaining({
      message: expect.stringContaining('of 32,768 bytes (default) and exceeds'),
    }),
    expect.objectContaining({
      message: expect.stringContaining('of 24,000 bytes and exceeds'),
    }),
  ])
})

test('counts inherited guidance and names the files that push the chain over', () => {
  const { cwd: workspace, home, invoke: run } = explainFixture()
  const cwd = join(workspace, 'nested')
  mkdirSync(cwd)
  const invoke = (args: string[]) => run(args, cwd)
  expect(invoke(['init']).code).toBe(0)
  mkdirSync(join(home, '.git'))

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      packs: {},
      hosts: ['codex'],
      scopes: { app: { packs: {} } },
    }),
  )

  put(cwd, 'app/index.ts', '')
  put(home, 'AGENTS.md', 'a'.repeat(32_768))
  put(workspace, 'AGENTS.md', 'Parent guidance.\n')

  const result = invoke(['sync'])
  expect(result.code).toBe(0)

  expect(result.stderr).toContain(
    "Content outside this project's Atlas sections reaches the Codex limit in ../../AGENTS.md (32,768 bytes) and ../AGENTS.md (17 bytes).",
  )

  expect(result.stderr).not.toContain('Shorten the authored rules')

  expect(existsSync(join(cwd, 'app', 'AGENTS.md'))).toBe(true)
  const budgets = preview(invoke(['sync', '--check', '--json']))
  expect(budgets[0]).not.toHaveProperty('rulesRecovery')
  expect(budgets[0]).not.toHaveProperty('overageLevel')

  expect(budgets.find(({ path }) => path === 'app/AGENTS.md')).toMatchObject({
    over: true,
    inheritedOverage: ['../../AGENTS.md', '../AGENTS.md'],
    files: [
      { path: '../../AGENTS.md', bytes: 32_768 },
      { path: '../AGENTS.md', bytes: 17 },
      { path: 'AGENTS.md', bytes: expect.any(Number) },
      { path: 'app/AGENTS.md', bytes: expect.any(Number) },
    ],
  })

  const doctor = invoke(['doctor', '--json'])
  expect(doctor.code).toBe(1)
  const diagnostics: DiagnosticJson[] = JSON.parse(doctor.stdout)

  expect(diagnostics).toContainEqual(
    expect.objectContaining({
      file: 'app/AGENTS.md',
      level: 'fail',
      next: [
        "Content outside this project's Atlas sections reaches the Codex limit in ../../AGENTS.md (32,768 bytes) and ../AGENTS.md (17 bytes).",
      ],
    }),
  )
})

test('uses rules section sizes and suggests the three largest enabled sections with scoped commands', () => {
  const { cwd, invoke } = explainFixture()
  expect(invoke(['init']).code).toBe(0)

  put(
    cwd,
    'catalog/review/1.0.0.md',
    '# Review\n\n' +
      ['One', 'Two', 'Two', 'Four']
        .map(
          (name, i) =>
            '## ' + name + '\n\n' + 'é'.repeat(5000 + i * 25) + '\n\n',
        )
        .join(''),
  )

  expect(invoke(['source', 'add', 'team', './catalog']).code).toBe(0)
  mkdirSync(join(cwd, 'app'))
  expect(invoke(['add', 'team/review', '--path', 'app']).code).toBe(0)

  const manifestFile = join(cwd, 'atlas.json')
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))

  put(
    cwd,
    'atlas.json',
    JSON.stringify({ ...manifest, hosts: ['antigravity'] }),
  )

  const plan = invoke(['sync', '--dry-run', '--json'])
  expect(plan.stderr).not.toContain('Antigravity guidance file')
  const budgets = preview(plan)
  const scoped = budgets.find(({ path }) => path === 'app/AGENTS.md')

  expect(scoped?.largestSections.map(({ heading }) => heading)).toEqual([
    'Four',
    'Two',
    'Two',
  ])

  expect(scoped?.largestSections.map(({ command }) => command)).toEqual([
    'atlas rules disable team/review --path=app Four',
    'atlas rules disable team/review --occurrence 2 --path=app Two',
    'atlas rules disable team/review --occurrence 1 --path=app Two',
  ])

  const rules = JSON.parse(invoke(['rules', '--path', 'app', '--json']).stdout)

  const enabled = rules.items[0].sections.filter(
    (section: { enabled: boolean }) => section.enabled,
  )

  expect(scoped?.largestSections.map(({ bytes }) => bytes)).toEqual(
    enabled
      .map((section: { bytes: number }) => section.bytes)
      .sort((a: number, b: number) => b - a)
      .slice(0, 3),
  )

  expect(invoke(['sync']).code).toBe(0)
  const doctor = invoke(['doctor', '--json'])
  expect(doctor.code).toBe(1)
  const diagnostics: DiagnosticJson[] = JSON.parse(doctor.stdout)

  const failed = diagnostics.find(
    ({ file, level }) => file === 'app/AGENTS.md' && level === 'fail',
  )

  expect(failed?.next).toHaveLength(3)

  expect(failed?.next?.[0]).toContain(
    'atlas rules disable team/review --path=app Four',
  )
})

test('checks all project budget hosts when the manifest omits hosts', () => {
  const { cwd, invoke } = explainFixture()
  expect(invoke(['init']).code).toBe(0)
  const budgets = preview(invoke(['sync', '--dry-run', '--json']))

  expect(budgets).toContainEqual(
    expect.objectContaining({
      host: 'antigravity',
      limit: 24_000,
      over: false,
    }),
  )

  expect(JSON.parse(invoke(['rules', '--json']).stdout).budgets).toHaveLength(2)

  put(cwd, 'atlas.json', JSON.stringify({ schema: 2, packs: {}, hosts: [] }))
  expect(preview(invoke(['sync', '--dry-run', '--json']))).toEqual([])
  expect(JSON.parse(invoke(['rules', '--json']).stdout).budgets).toEqual([])
})

test('checks the personal file that Antigravity loads', () => {
  const { home, invoke } = explainFixture()
  const scope = ['--scope', 'user', '--home', home]

  put(
    home,
    '.atlas/atlas.json',
    JSON.stringify({ schema: 2, packs: {}, hosts: ['antigravity'] }),
  )

  put(home, '.atlas/rules/personal.md', 'é'.repeat(12_100) + '\n')
  const sync = invoke(['sync', ...scope])

  expect(sync.code).toBe(0)
  expect(sync.stderr).toContain('Antigravity guidance file')
  const budgets = preview(invoke(['sync', '--check', '--json', ...scope]))

  expect(budgets).toEqual([
    expect.objectContaining({
      path: '~/.gemini/AGENTS.md',
      host: 'antigravity',
      over: true,
    }),
  ])

  const doctor = invoke(['doctor', ...scope])
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    'Shorten the authored rules in ~/.atlas/rules/.',
  )

  const json = invoke(['doctor', ...scope, '--json'])
  expect(json.code).toBe(1)
  const diagnostics: DiagnosticJson[] = JSON.parse(json.stdout)

  expect(diagnostics.filter(({ ok }) => !ok)).toEqual([
    expect.objectContaining({
      file: '~/.gemini/AGENTS.md',
      level: 'fail',
      message: expect.stringContaining('of 24,000 bytes and exceeds the limit'),
      next: ['Shorten the authored rules in ~/.atlas/rules/.'],
    }),
  ])
})

test('a personal budget suggests the rules picker with the same home for an unquotable heading', () => {
  const { home, invoke } = explainFixture()
  const scope = ['--scope', 'user', '--home', home]

  put(
    home,
    '.atlas/atlas.json',
    JSON.stringify({
      schema: 2,
      packs: {},
      hosts: ['antigravity'],
    }),
  )

  put(
    home,
    'catalog/review/1.0.0.md',
    '# Review\n\n## A\0B\n\n' + 'é'.repeat(12_100) + '\n',
  )

  expect(invoke(['init', ...scope]).code).toBe(0)

  expect(
    invoke(['source', 'add', 'team', join(home, 'catalog'), ...scope]).code,
  ).toBe(0)

  expect(invoke(['add', 'team/review', ...scope]).code).toBe(0)

  const budgets = preview(invoke(['sync', '--dry-run', '--json', ...scope]))
  expect(budgets[0]?.largestSections[0]?.command).toBeNull()

  const doctor = invoke(['doctor', '--json', ...scope])
  expect(doctor.code).toBe(1)
  const diagnostics: DiagnosticJson[] = JSON.parse(doctor.stdout)

  const budget = diagnostics.find(({ message }) =>
    message.includes('Antigravity'),
  )

  expect(budget?.next?.[0]).toContain('atlas rules -i --scope user --home=')
  expect(budget?.next?.[0]).toContain(home.replaceAll('\\', '/'))
})
