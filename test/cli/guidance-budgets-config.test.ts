import { chmodSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { preview } from '../support/budget-preview.ts'
import { removeFixtures } from '../support/cli.ts'
import { explainFixture, put } from '../support/explain.ts'

afterEach(removeFixtures)

test('uses the selected Codex user config and skips untargeted Antigravity', () => {
  const { cwd, home, invoke } = explainFixture()
  expect(invoke(['init']).code).toBe(0)
  const otherHome = join(home, 'override')

  put(
    cwd,
    'atlas.json',
    JSON.stringify({ schema: 2, packs: {}, hosts: ['codex'] }),
  )

  put(cwd, '.atlas/rules/project.md', 'b'.repeat(33_000) + '\n')
  put(home, '.codex/config.toml', 'project_doc_max_bytes = 100\n')
  put(otherHome, '.codex/config.toml', 'project_doc_max_bytes = 65536\n')
  put(cwd, '.codex/config.toml', 'project_doc_max_bytes = 10\n')
  put(otherHome, '.codex/review.config.toml', 'project_doc_max_bytes = 20\n')
  const options = ['--home', otherHome]
  const args = ['sync', '--dry-run', '--json', ...options]
  const high = preview(invoke(args))

  expect(high).toEqual([
    expect.objectContaining({
      host: 'codex',
      limit: 65_536,
      limitSource: 'user-config',
      over: false,
    }),
  ])

  expect(invoke(['sync', ...options]).code).toBe(0)
  expect(invoke(['doctor', ...options]).code).toBe(0)

  put(otherHome, '.codex/config.toml', 'project_doc_max_bytes = 0\n')

  expect(preview(invoke(args))[0]).toMatchObject({
    limit: 0,
    limitSource: 'user-config',
    over: true,
  })

  expect(invoke(['doctor', ...options]).code).toBe(1)

  for (const text of [
    '# No budget\n',
    'project_doc_max_bytes = -5\n',
    'project_doc_max_bytes = 20.0\n',
    'project_doc_max_bytes = "20"\n',
    'project_doc_max_bytes = [\n',
  ]) {
    put(otherHome, '.codex/config.toml', text)

    expect(preview(invoke(args))[0]).toMatchObject({
      limit: 32_768,
      limitSource: 'default',
      over: true,
    })
  }
})

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'uses the default for an unreadable Codex user config',
  () => {
    const { cwd, home, invoke } = explainFixture()
    expect(invoke(['init']).code).toBe(0)

    put(
      cwd,
      'atlas.json',
      JSON.stringify({ schema: 2, packs: {}, hosts: ['codex'] }),
    )

    put(home, '.codex/config.toml', 'project_doc_max_bytes = 10\n')
    const config = join(home, '.codex/config.toml')
    chmodSync(config, 0o000)

    try {
      expect(preview(invoke(['sync', '--dry-run', '--json']))[0]).toMatchObject(
        {
          limit: 32_768,
          limitSource: 'default',
          over: false,
        },
      )
    } finally {
      chmodSync(config, 0o600)
    }
  },
)

test('uses CODEX_HOME and measures the same blank override as explain', () => {
  const { cwd, home, invoke } = explainFixture()
  expect(invoke(['init']).code).toBe(0)
  const codexHome = join(home, 'custom-codex')
  const env = { CODEX_HOME: codexHome }

  put(
    cwd,
    'atlas.json',
    JSON.stringify({ schema: 2, packs: {}, hosts: ['codex'] }),
  )

  put(home, '.codex/config.toml', 'project_doc_max_bytes = 32768\n')
  put(codexHome, 'config.toml', 'project_doc_max_bytes = 1\n')
  put(cwd, 'AGENTS.override.md', ' \t\n')
  const budget = preview(invoke(['sync', '--dry-run', '--json'], cwd, env))[0]

  expect(budget).toMatchObject({
    bytes: 0,
    limit: 1,
    limitSource: 'user-config',
    over: false,
    files: [{ path: 'AGENTS.override.md', bytes: 0 }],
  })

  const result = invoke(['explain', '--host', 'codex', '--json'], cwd, env)
  expect(result.code).toBe(0)

  expect(JSON.parse(result.stdout).hosts[0].budgets[0].bytes).toBe(
    budget?.bytes,
  )
})
