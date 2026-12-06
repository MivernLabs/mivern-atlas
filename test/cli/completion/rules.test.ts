import { afterEach, expect, test } from 'bun:test'
import { githubFixtureEnvironment } from '../../support/child-environment.ts'
import { guidanceDigest } from '../../../src/lock/index.ts'
import { cli, fixture, put, removeFixtures, run } from '../../support/scopes.ts'

afterEach(removeFixtures)

function candidates(cwd: string, ...args: string[]): string[] {
  const result = run(cwd, '__complete', '--', 'rules', ...args)

  expect(result.code).toBe(0)
  expect(result.stderr).toBe('')

  return result.stdout
    .trimEnd()
    .split('\n')
    .slice(0, -1)
    .map((line) => line.split('\t')[0]!)
}

test('offers selected packs, scoped headings and stale disabled headings', () => {
  const cwd = fixture()
  const markdown = '## Do things\n\nRun it.\n\n## Do more\n\nContinue.\n'
  put(cwd, 'catalog/check/1.0.0.md', markdown)

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      sources: { team: './catalog' },
      packs: { core: '1.2.0' },
      scopes: {
        'apps/web': {
          packs: {
            'team/check': {
              version: '1.0.0',
              sha256: guidanceDigest(markdown),
            },
          },
          disabled: { 'team/check': ['Do things', 'Gone'] },
        },
      },
    }),
  )

  expect(candidates(cwd, '')).toEqual([
    'disable',
    'enable',
    'proposals',
    'approve',
    'decline',
  ])

  expect(candidates(cwd, 'disable', '')).toEqual(['core'])

  expect(candidates(cwd, 'disable', 'core', 'Spacing')).toEqual([
    'Spacing within functions',
  ])

  expect(candidates(cwd, 'disable', '--path=apps/web', '')).toEqual([
    'team/check',
  ])

  expect(
    candidates(cwd, 'disable', '--path=apps/web', 'team/check', 'Do'),
  ).toEqual(['Do things', 'Do more'])

  expect(
    candidates(cwd, 'enable', '--path=apps/web', 'team/check', ''),
  ).toEqual(['Do things', 'Gone'])
})

test('an uncached Github pin offers no disable headings and still offers stored enable headings', () => {
  const cwd = fixture()

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      sources: { team: { repo: 'acme/packs', ref: 'a'.repeat(40) } },
      packs: { 'team/check': { version: '1.0.0', sha256: 'b'.repeat(64) } },
      disabled: { 'team/check': ['Gone'] },
    }),
  )

  put(
    cwd,
    'refuse-fetch.ts',
    'globalThis.fetch = () => { console.error("unexpected fetch"); process.exit(99) }',
  )

  const result = Bun.spawnSync(
    [
      process.execPath,
      '--preload',
      cwd + '/refuse-fetch.ts',
      cli,
      '__complete',
      '--',
      'rules',
      'disable',
      'team/check',
      '',
    ],
    {
      cwd,
      env: githubFixtureEnvironment(cwd, { NO_COLOR: '1' }),
    },
  )

  expect(result.exitCode).toBe(0)
  expect(result.stderr.toString()).toBe('')
  expect(result.stdout.toString()).toBe(':4\n')
  expect(candidates(cwd, 'enable', 'team/check', '')).toEqual(['Gone'])
})
