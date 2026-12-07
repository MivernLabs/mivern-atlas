import { symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { preview } from '../support/budget-preview.ts'
import { removeFixtures } from '../support/cli.ts'
import { explainFixture, explanationJson, put } from '../support/explain.ts'

afterEach(removeFixtures)

test('explain, rules and doctor measure the same Codex chain through a custom marker', () => {
  const { cwd, home, invoke } = explainFixture()
  const project = join(cwd, 'packages', 'nested')
  put(cwd, '.workspace', '')
  put(home, 'AGENTS.md', 'Outside the marker.\n')
  put(cwd, 'AGENTS.md', 'a'.repeat(32_768) + '\n')
  put(cwd, 'packages/TEAM.md', 'Parent fallback.\n')

  put(
    project,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      hosts: ['codex'],
      packs: {},
      scopes: { app: { packs: {} } },
    }),
  )

  put(project, 'app/index.ts', '')

  put(
    home,
    '.codex/config.toml',
    'project_root_markers = [".workspace"]\nproject_doc_fallback_filenames = ["TEAM.md"]\n',
  )

  expect(invoke(['init'], project).code).toBe(0)
  expect(invoke(['sync'], project).code).toBe(0)

  const explained = explanationJson(
    invoke(['explain', 'app', '--host', 'codex', '--json'], project),
  ).hosts[0]?.budgets[0]

  const rules = invoke(['rules', '--path', 'app', '--json'], project)
  expect(rules.code).toBe(0)
  const codex = JSON.parse(rules.stdout).budgets[0]
  const paths = ['../../AGENTS.md', '../TEAM.md', 'AGENTS.md', 'app/AGENTS.md']

  expect(explained?.files).toEqual(paths)
  expect(codex.files.map(({ path }: { path: string }) => path)).toEqual(paths)
  expect(explained?.bytes).toBe(codex.bytes)

  const sync = preview(invoke(['sync', '--dry-run', '--json'], project)).find(
    ({ path }) => path === 'app/AGENTS.md',
  )

  expect(sync?.files).toEqual(codex.files)
  expect(sync?.bytes).toBe(codex.bytes)

  const doctor = invoke(['doctor'], project)
  expect(doctor.code).toBe(1)

  const formatted = (bytes: number) => bytes.toLocaleString('en-US')

  const measuredFiles = new Intl.ListFormat('en-US').format(
    codex.files.map(
      ({ path, bytes }: { path: string; bytes: number }) =>
        `${path} (${formatted(bytes)} bytes)`,
    ),
  )

  expect(doctor.stdout).toContain(
    `Codex guidance chain uses ${formatted(codex.bytes)} of 32,768 bytes (default) and exceeds the limit. Atlas measured ${measuredFiles}.`,
  )
})

test('loads fallback names from trusted Codex project layers in precedence order', () => {
  const { cwd, home, invoke } = explainFixture()
  const nested = join(cwd, 'package')
  put(cwd, '.git/HEAD', 'ref: refs/heads/main\n')
  put(nested, 'atlas.json', JSON.stringify({ schema: 2, packs: {} }))
  put(cwd, 'USER.md', 'User fallback.\n')
  put(cwd, 'ROOT.md', 'Root fallback.\n')
  put(cwd, 'NESTED.md', 'Nested fallback.\n')

  put(
    cwd,
    '.codex/config.toml',
    'project_doc_fallback_filenames = ["ROOT.md"]\n',
  )

  put(
    nested,
    '.codex/config.toml',
    'project_doc_fallback_filenames = ["NESTED.md"]\n',
  )

  const user = 'project_doc_fallback_filenames = ["USER.md"]\n'
  const trust = `[projects.${JSON.stringify(cwd)}]\ntrust_level = "trusted"\n`
  const args = ['explain', '--host', 'codex', '--json']

  function chain(): string[] | undefined {
    return explanationJson(
      invoke(args, nested),
    ).hosts[0]?.budgets[0]?.files.slice()
  }

  put(home, '.codex/config.toml', user)
  expect(chain()).toEqual(['../USER.md'])

  put(home, '.codex/config.toml', user + trust)
  expect(chain()).toEqual(['../NESTED.md'])

  put(
    home,
    '.codex/config.toml',
    user +
      trust +
      `[projects.${JSON.stringify(nested)}]\ntrust_level = "untrusted"\n`,
  )

  expect(chain()).toEqual(['../ROOT.md'])
})

test('uses a Git directory with HEAD as the root for trusted layers', () => {
  const { cwd, home, invoke } = explainFixture()
  const nested = join(cwd, 'package')
  put(cwd, '.git/HEAD', 'ref: refs/heads/main\n')
  put(nested, '.git/incomplete', '')
  put(nested, 'atlas.json', JSON.stringify({ schema: 2, packs: {} }))
  put(nested, 'TEAM.md', 'Trusted fallback.\n')

  put(
    cwd,
    '.codex/config.toml',
    'project_doc_fallback_filenames = ["TEAM.md"]\n',
  )

  put(
    home,
    '.codex/config.toml',
    `[projects.${JSON.stringify(cwd)}]\ntrust_level = "trusted"\n`,
  )

  const result = explanationJson(
    invoke(['explain', '--host', 'codex', '--json'], nested),
  )

  expect(result.hosts[0]?.budgets[0]?.files).toEqual(['TEAM.md'])
})

test('reads a linked copy of the Codex user config only as user settings', () => {
  const { cwd, home, invoke } = explainFixture()
  put(cwd, 'atlas.json', JSON.stringify({ schema: 2, packs: {} }))

  put(
    home,
    '.codex/config.toml',
    'project_doc_fallback_filenames = 42\n' +
      `[projects.${JSON.stringify(cwd)}]\ntrust_level = "trusted"\n`,
  )

  symlinkSync(join(home, '.codex'), join(cwd, '.codex'), 'junction')

  const result = explanationJson(
    invoke(['explain', '--host', 'codex', '--json']),
  )

  expect(result.hosts[0]?.diagnostics).toEqual([
    {
      path: '../.codex/config.toml',
      message: expect.stringContaining(
        'project_doc_fallback_filenames must contain strings',
      ),
    },
  ])
})

test('doctor reports Codex settings errors once across scopes', () => {
  const { cwd, home, invoke } = explainFixture()

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      packs: {},
      scopes: { client: { packs: {} }, server: { packs: {} } },
    }),
  )

  put(cwd, 'client/index.ts', '')
  put(cwd, 'server/index.ts', '')
  put(home, '.codex/config.toml', 'project_root_markers = [\n')
  expect(invoke(['init']).code).toBe(0)
  expect(invoke(['sync']).code).toBe(0)

  const result = invoke(['doctor'])
  expect(result.code).toBe(0)

  expect(
    result.stdout.match(/The file contains invalid TOML syntax/g),
  ).toHaveLength(1)
})
