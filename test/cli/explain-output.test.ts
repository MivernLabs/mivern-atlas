import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { type GuidanceRules } from '../../src/project/index.ts'
import { removeFixtures } from '../support/cli.ts'
import { explainFixture, explanationJson, put } from '../support/explain.ts'

afterEach(removeFixtures)

test('matches rules sections and budgets after sync and labels human-readable findings', () => {
  const { cwd, invoke } = explainFixture()

  expect(invoke(['init']).code).toBe(0)

  put(
    cwd,
    'catalog/review/1.0.0.md',
    '# Review\n\n## Check\n\nFirst.\n\n## Check\n\nSecond.\n',
  )

  put(
    cwd,
    'catalog/unsafe/1.0.0.md',
    '## Keep\n\nSee [ref].\n\n## Skip\n\n[ref]: https://example.com\n',
  )

  expect(invoke(['source', 'add', 'team', './catalog']).code).toBe(0)
  expect(invoke(['add', 'team/review', 'team/unsafe']).code).toBe(0)

  expect(
    invoke(['rules', 'disable', 'team/review', 'Check', '--occurrence', '2'])
      .code,
  ).toBe(0)

  // The CLI refuses to save an unsafe toggle. A manifest edited by hand
  // still renders the entire pack when sync sees that configured toggle.
  const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))
  manifest.disabled['team/unsafe'] = ['Skip']
  put(cwd, 'atlas.json', JSON.stringify(manifest))

  expect(invoke(['sync']).code).toBe(0)
  put(cwd, 'AGENTS.override.md', 'Read current notes.\n'.repeat(1900))

  put(
    cwd,
    'skill/SKILL.md',
    '---\nname: review-check\ndescription: Review changes.\n---\n',
  )

  expect(invoke(['skill', 'add', './skill', '--host', 'codex']).code).toBe(0)
  const rulesResult = invoke(['rules', '--json'])

  expect(rulesResult.code).toBe(0)
  const rules: GuidanceRules = JSON.parse(rulesResult.stdout)

  const result = explanationJson(
    invoke(['explain', '--host', 'codex', '--host', 'antigravity', '--json']),
  )

  expect(
    result.groups[0]?.packs.map(({ name, version, sections }) => ({
      name,
      version,
      sections,
    })),
  ).toEqual(
    rules.items.flatMap((item) =>
      item.kind === 'pack'
        ? [
            {
              name: item.name,
              version: item.version,
              sections: item.sections.map(
                ({ bytes: _bytes, ...section }) => section,
              ),
            },
          ]
        : [],
    ),
  )

  expect(
    result.groups[0]?.packs
      .find(({ name }) => name === 'team/unsafe')
      ?.sections.every(({ enabled }) => enabled),
  ).toBe(true)

  expect(
    result.groups[0]?.packs.find(({ name }) => name === 'team/review')
      ?.sections,
  ).toEqual([
    { heading: 'Check', occurrence: 1, enabled: true },
    { heading: 'Check', occurrence: 2, enabled: false },
  ])

  expect(
    result.hosts.flatMap(({ id, budgets }) =>
      budgets.map(({ over: _over, files, ...budget }) => ({
        host: id,
        ...budget,
        files,
      })),
    ),
  ).toEqual(
    rules.budgets.map(({ files, ...budget }) => ({
      ...budget,
      files: files.map(({ path }) => path),
    })),
  )

  const plain = invoke(['explain', '--host', 'codex', '--host', 'gemini'])

  expect(plain.code).toBe(0)

  expect(plain.stdout).toMatch(
    /Budget \d+ \/ 32768 bytes \(default\) over limit/,
  )

  for (const fragment of [
    '(bundled)',
    '(local source team at ./catalog)',
    'Enabled Check (1)',
    'Disabled Check (2)',
    'over limit',
    'requires host configuration',
    'Skill review-check',
  ])
    expect(plain.stdout).toContain(fragment)
})

test('reports no selected hosts in a profile with an empty hosts list', () => {
  const { home, invoke } = explainFixture()

  put(
    home,
    '.atlas/atlas.json',
    JSON.stringify({ schema: 2, packs: {}, hosts: [] }),
  )

  const result = invoke(['explain', '--scope', 'user'])

  expect(result.code).toBe(0)
  expect(result.stdout).toContain('No hosts selected.')
})

test.skipIf(process.platform === 'win32')(
  'escapes control characters in both file and budget paths',
  () => {
    const { cwd, invoke } = explainFixture()
    const folder = 'team\twork'
    const path = `${folder}/AGENTS.md`
    const escapedPath = 'team\\u0009work/AGENTS.md'

    put(cwd, 'atlas.json', JSON.stringify({ schema: 2, packs: {} }))
    put(cwd, path, 'Read the team guide.\n')

    const result = invoke(['explain', folder, '--host', 'codex'])

    expect(result.code).toBe(0)
    expect(result.stdout).toContain(`File ${escapedPath}`)

    const budget = result.stdout
      .split('\n')
      .find((line) => line.startsWith('  Budget '))

    expect(budget).toContain(escapedPath)
    expect(result.stdout).not.toContain(path)
  },
)
