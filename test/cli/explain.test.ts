import { realpathSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { guidanceDigest, writeCachedPack } from '../../src/lock/index.ts'
import { githubPackLocation } from '../../src/manifest/index.ts'
import { portablePath } from '../../src/files/index.ts'
import { removeFixtures } from '../support/cli.ts'
import { explainFixture, explanationJson, put } from '../support/explain.ts'

afterEach(removeFixtures)

test('explains ancestor scopes, local provenance, actual host files and installed skills', () => {
  const { cwd, invoke } = explainFixture()

  expect(invoke(['init']).code).toBe(0)
  mkdirSync(join(cwd, '.git'))

  put(
    cwd,
    'catalog/review/1.0.0.md',
    '# Review\n\n## Local checks\n\nReview components.\n',
  )

  expect(invoke(['source', 'add', 'team', './catalog']).code).toBe(0)
  put(cwd, 'apps/web/src/index.ts', 'export {}\n')
  put(cwd, '.atlas/rules/shared.md', 'Use shared checks.\n')
  put(cwd, '.atlas/scopes/apps/web/frontend.md', 'Use web checks.\n')
  expect(invoke(['add', 'core']).code).toBe(0)
  expect(invoke(['add', 'core', '--path', 'apps']).code).toBe(0)
  expect(invoke(['add', 'team/review', '--path', 'apps/web']).code).toBe(0)

  expect(
    invoke([
      'rules',
      'disable',
      'team/review',
      'Local checks',
      '--path',
      'apps/web',
    ]).code,
  ).toBe(0)

  put(
    cwd,
    'skill/SKILL.md',
    '---\nname: review-check\ndescription: Review local components.\n---\n\n# Review\n',
  )

  expect(invoke(['skill', 'add', './skill', '--host', 'codex']).code).toBe(0)
  const override = 'Check the café guide.\n'.repeat(1600)
  put(cwd, 'apps/AGENTS.override.md', override)
  put(cwd, 'apps/web/src/CLAUDE.md', '# Source guidance\n')
  put(cwd, 'apps/web/src/AGENTS.md', '# Codex source guidance\n')

  const result = explanationJson(
    invoke(
      [
        'explain',
        'index.ts',
        '--host',
        'codex',
        '--host',
        'claude',
        '--host',
        'antigravity',
        '--json',
      ],
      join(cwd, 'apps/web/src'),
    ),
  )

  expect(result.schema).toBe(1)
  expect(result.root).toBe(portablePath(realpathSync(cwd)))
  expect(result.folder).toBe('apps/web')

  expect(result.groups.map(({ folder }) => folder)).toEqual([
    null,
    'apps',
    'apps/web',
  ])

  expect(result.groups[0]?.rules).toContain('.atlas/rules/shared.md')
  expect(result.groups[0]?.packs[0]?.source).toEqual({ kind: 'bundled' })

  expect(result.groups[2]?.rules).toEqual([
    '.atlas/scopes/apps/web/frontend.md',
  ])

  expect(result.groups[2]?.packs[0]).toMatchObject({
    name: 'team/review',
    version: '1.0.0',
    source: { kind: 'local', alias: 'team', path: './catalog' },
    sections: [{ heading: 'Local checks', enabled: false }],
  })

  const [codex, claude, antigravity] = result.hosts

  const files = [
    'AGENTS.md',
    'apps/AGENTS.override.md',
    'apps/web/AGENTS.md',
    'apps/web/src/AGENTS.md',
  ]

  const bytes = files.reduce(
    (sum, path) => sum + readFileSync(join(cwd, path)).length,
    0,
  )

  expect(codex?.budgets).toEqual([{ files, bytes, limit: 32_768, over: true }])
  expect(codex?.files.map(({ group }) => group)).toEqual([0, null, 2, null])

  expect(codex?.skills).toEqual([
    {
      name: 'review-check',
      path: '.agents/skills/review-check/SKILL.md',
      source: 'path:skill',
      revision: null,
    },
  ])

  expect(claude?.files.map(({ path }) => path)).toEqual([
    'CLAUDE.md',
    'AGENTS.md',
    'apps/CLAUDE.md',
    'apps/AGENTS.md',
    'apps/web/CLAUDE.md',
    'apps/web/AGENTS.md',
    'apps/web/src/CLAUDE.md',
  ])

  expect(claude?.skills).toEqual([])

  expect(antigravity?.files.map(({ discovery }) => discovery)).toEqual([
    'automatic',
    'manual',
    'manual',
  ])

  expect(antigravity?.budgets.map(({ limit, over }) => [limit, over])).toEqual(
    Array(3).fill([24_000, false]),
  )
})

test('reports a missing GitHub cache and reads a verified cache without writes or fetches', () => {
  const { cwd, home, invoke } = explainFixture()

  const source = {
    repo: 'https://github.com/Example/Handbook.git',
    ref: 'a'.repeat(40),
    path: 'packs',
  }

  const markdown = '# Remote\n\n## Check\n'
  const sha256 = guidanceDigest(markdown)
  const pin = { version: '1.0.0', sha256 }

  const locked = {
    ...pin,
    source: githubPackLocation(source),
    commit: source.ref,
  }

  const args = ['explain', '--host', 'codex', '--json']

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      sources: { team: source },
      packs: { 'team/review': pin },
    }),
  )

  put(
    cwd,
    'atlas.lock.json',
    JSON.stringify({ schema: 1, packs: { 'team/review': locked } }),
  )

  const failed = invoke(args)
  expect(failed.code).toBe(1)
  expect(failed.stdout).toBe('')

  expect(failed.stderr).toContain(
    'Atlas has no verified cached copy of "team/review".',
  )

  expect(failed.stderr).toContain('Run atlas sync online first.')
  expect(readdirSync(cwd).sort()).toEqual(['atlas.json', 'atlas.lock.json'])

  const cache = join(cwd, '.atlas', 'cache')
  mkdirSync(cache, { recursive: true })
  writeCachedPack(cache, locked, markdown)

  function snapshot(): Record<string, string> {
    return Object.fromEntries(
      readdirSync(home, { recursive: true, withFileTypes: true }).map(
        (entry) => {
          const path = join(entry.parentPath, entry.name)

          return [
            path,
            entry.isDirectory()
              ? 'directory'
              : readFileSync(path).toString('base64'),
          ]
        },
      ),
    )
  }

  const before = snapshot()
  const result = explanationJson(invoke(args))

  expect(snapshot()).toEqual(before)

  expect(invoke(['explain', '--host', 'codex']).stdout).toContain(
    `GitHub source team at Example/Handbook/packs@${source.ref}`,
  )

  expect(snapshot()).toEqual(before)

  expect(result.groups[0]?.packs[0]?.source).toEqual({
    kind: 'github',
    alias: 'team',
    repository: 'Example/Handbook',
    path: 'packs',
    commit: source.ref,
  })

  expect(result.hosts[0]?.files).toEqual([])

  expect(readdirSync(cwd).sort()).toEqual([
    '.atlas',
    'atlas.json',
    'atlas.lock.json',
  ])

  expect(readdirSync(cache)).toEqual([`${sha256}.md`])
})

test('separates path failures from rejected options and operands', () => {
  const { invoke } = explainFixture()
  const noProject = invoke(['explain'])
  expect(noProject.code).toBe(1)
  expect(noProject.stderr).toContain('atlas init')

  const missing = invoke(['explain', 'missing'])
  expect(missing.code).toBe(1)
  expect(missing.stderr).toContain('Expected an existing file or directory')

  const invalidHost = invoke(['explain', '--host', 'codx'])
  expect(invalidHost.code).toBe(2)
  expect(invalidHost.stderr).toContain('codex')
  expect(invoke(['explain', 'one', 'two']).code).toBe(2)
})
