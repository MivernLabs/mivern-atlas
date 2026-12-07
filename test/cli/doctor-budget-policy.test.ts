import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { type DiagnosticJson } from '../../src/project/index.ts'
import { removeFixtures } from '../support/cli.ts'
import { explainFixture, put } from '../support/explain.ts'

afterEach(removeFixtures)

test('only a listed project host can fail doctor on a budget overage', () => {
  const { cwd, invoke } = explainFixture()
  const manifest = { schema: 2, packs: {} }
  put(cwd, 'atlas.json', JSON.stringify(manifest))

  expect(invoke(['init']).code).toBe(0)
  put(cwd, '.atlas/rules/project.md', 'é'.repeat(12_100) + '\n')
  expect(invoke(['sync']).code).toBe(0)

  const warning = invoke(['doctor'])
  expect(warning.code).toBe(0)

  expect(warning.stdout).toMatch(
    /  ! AGENTS\.md +Antigravity guidance file uses .+ of 24,000 bytes and exceeds the limit\./,
  )

  expect(warning.stdout).toContain('0 failed')
  expect(warning.stdout).toContain('1 warning')

  const enforcementStep =
    'To make doctor fail on this overage, add a hosts list to atlas.json with every host you use, including antigravity. Doctor then checks budgets only for those hosts.'

  expect(warning.stdout).toContain(enforcementStep)

  const unlisted = invoke(['doctor', '--json'])
  expect(unlisted.code).toBe(0)
  const warnings: DiagnosticJson[] = JSON.parse(unlisted.stdout)

  const antigravity = warnings.find(({ message }) =>
    message.startsWith('Antigravity guidance file uses'),
  )

  expect(antigravity).toMatchObject({
    ok: true,
    level: 'warn',
    next: ['Shorten the authored rules in .atlas/rules/.', enforcementStep],
  })

  put(
    cwd,
    'atlas.json',
    JSON.stringify({ ...manifest, hosts: ['antigravity'] }),
  )

  const listed = invoke(['doctor', '--json'])
  expect(listed.code).toBe(1)
  const failures: DiagnosticJson[] = JSON.parse(listed.stdout)

  expect(failures.filter(({ ok }) => !ok)).toEqual([
    expect.objectContaining({
      file: 'AGENTS.md',
      ok: false,
      level: 'fail',
      message: expect.stringContaining('Antigravity guidance file uses'),
      next: ['Shorten the authored rules in .atlas/rules/.'],
    }),
  ])

  put(cwd, 'atlas.json', JSON.stringify({ ...manifest, hosts: ['codex'] }))

  const codexOnly = invoke(['doctor'])
  expect(codexOnly.code).toBe(0)
  expect(codexOnly.stdout).toContain('Codex guidance chain uses')
  expect(codexOnly.stdout).not.toContain('Antigravity guidance file')

  put(cwd, 'atlas.json', JSON.stringify({ ...manifest, hosts: [] }))

  const none = invoke(['doctor', '--json'])
  expect(none.code).toBe(0)
  const diagnostics: DiagnosticJson[] = JSON.parse(none.stdout)

  expect(
    diagnostics.filter(({ message }) =>
      /^(Antigravity guidance file|Codex guidance chain) uses/.test(message),
    ),
  ).toEqual([])
})

test('doctor enforces the budget of a detected personal host', () => {
  const { cwd, home, invoke } = explainFixture()
  const scope = ['--scope', 'user', '--home', home]
  const env = { PATH: '' }
  mkdirSync(join(home, '.gemini', 'antigravity'), { recursive: true })
  put(home, '.atlas/atlas.json', JSON.stringify({ schema: 2, packs: {} }))
  put(home, '.atlas/rules/personal.md', 'é'.repeat(12_100) + '\n')
  expect(invoke(['sync', ...scope], cwd, env).code).toBe(0)

  const doctor = invoke(['doctor', ...scope, '--json'], cwd, env)
  expect(doctor.code).toBe(1)
  const diagnostics: DiagnosticJson[] = JSON.parse(doctor.stdout)

  expect(diagnostics.filter(({ ok }) => !ok)).toEqual([
    expect.objectContaining({
      file: '~/.gemini/AGENTS.md',
      level: 'fail',
      message: expect.stringContaining('of 24,000 bytes and exceeds the limit'),
    }),
  ])
})
