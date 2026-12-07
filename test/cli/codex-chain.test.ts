import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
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
    JSON.stringify({ schema: 2, packs: {}, scopes: { app: { packs: {} } } }),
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

  const doctor = invoke(['doctor'], project)
  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toContain(
    `Codex guidance chain (${paths.join(' + ')}) is ${codex.bytes} bytes`,
  )
})

test('loads fallback names from trusted Codex project layers in precedence order', () => {
  const { cwd, home, invoke } = explainFixture()
  const nested = join(cwd, 'package')
  put(cwd, '.git/marker', '')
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
