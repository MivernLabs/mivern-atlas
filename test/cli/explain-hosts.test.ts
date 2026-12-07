import { afterEach, expect, test } from 'bun:test'
import { portablePath } from '../../src/files/index.ts'
import { removeFixtures } from '../support/cli.ts'
import { explainFixture, explanationJson, put } from '../support/explain.ts'

afterEach(removeFixtures)

test('follows the supported project discovery for Gemini, Cursor and Zed', () => {
  const { cwd, invoke } = explainFixture()

  put(
    cwd,
    'atlas.json',
    JSON.stringify({ schema: 2, packs: {}, scopes: { web: { packs: {} } } }),
  )

  put(cwd, 'AGENTS.md', '# Root instructions\n')
  put(cwd, '.rules', '# Zed instructions\n')
  put(cwd, 'GEMINI.md', '@AGENTS.md\n')
  put(cwd, 'web/AGENTS.md', '# Web instructions\n')

  const result = explanationJson(
    invoke([
      'explain',
      'web',
      '--host',
      'gemini',
      '--host',
      'cursor',
      '--host',
      'zed',
      '--json',
    ]),
  )

  expect(
    result.hosts.map(({ id, files }) => [
      id,
      files.map(({ path, discovery }) => [path, discovery]),
    ]),
  ).toEqual([
    [
      'gemini',
      [
        ['GEMINI.md', 'automatic'],
        ['AGENTS.md', 'automatic'],
        ['web/AGENTS.md', 'configuration'],
      ],
    ],
    [
      'cursor',
      [
        ['AGENTS.md', 'automatic'],
        ['web/AGENTS.md', 'automatic'],
      ],
    ],
    [
      'zed',
      [
        ['.rules', 'automatic'],
        ['web/AGENTS.md', 'manual'],
      ],
    ],
  ])
})

test('uses personal rules and scoped host targets in a temporary home', () => {
  const { cwd, home, invoke } = explainFixture()
  const profile = ['--scope', 'user', '--home', home]

  expect(invoke(['init', ...profile]).code).toBe(0)

  put(
    home,
    '.atlas/atlas.json',
    JSON.stringify({ schema: 2, packs: {}, hosts: ['gemini', 'antigravity'] }),
  )

  put(home, '.atlas/rules/personal.md', 'Use personal checks.\n')
  expect(invoke(['sync', ...profile]).code).toBe(0)

  const result = explanationJson(invoke(['explain', ...profile, '--json']))
  expect(result.path).toBe(portablePath(cwd))
  expect(result.scope).toBe('user')
  expect(result.folder).toBeNull()

  expect(
    result.hosts.map(({ inheritedGuidance }) => inheritedGuidance),
  ).toEqual([null, null])

  expect(result.groups).toEqual([
    { folder: null, rules: ['~/.atlas/rules/personal.md'], packs: [] },
  ])

  expect(
    result.hosts.map(({ id, files }) => [
      id,
      files.map(({ path, group }) => [path, group]),
    ]),
  ).toEqual([
    [
      'antigravity',
      [
        ['~/.gemini/AGENTS.md', 0],
        ['~/.gemini/GEMINI.md', null],
      ],
    ],
    [
      'gemini',
      [
        ['~/.gemini/GEMINI.md', null],
        ['~/.gemini/AGENTS.md', 0],
      ],
    ],
  ])
})

test('reads personal files for an explicit host outside the profile and uses the OpenCode fallback', () => {
  const { home, invoke } = explainFixture()

  put(
    home,
    '.atlas/atlas.json',
    JSON.stringify({ schema: 2, packs: {}, hosts: ['gemini'] }),
  )

  put(home, '.claude/CLAUDE.md', '# Global fallback\n')
  expect(invoke(['sync', '--scope', 'user']).code).toBe(0)

  const result = explanationJson(
    invoke([
      'explain',
      '--scope',
      'user',
      '--host',
      'antigravity',
      '--host',
      'opencode',
      '--json',
    ]),
  )

  const [opencode, antigravity] = result.hosts

  expect(opencode?.files.map(({ path }) => path)).toEqual([
    '~/.claude/CLAUDE.md',
  ])

  expect(antigravity?.files.map(({ path }) => path)).toEqual([
    '~/.gemini/AGENTS.md',
    '~/.gemini/GEMINI.md',
  ])

  expect(antigravity?.budgets).toHaveLength(2)
})

test('shows nested files for scoped readers and manual reads for root-only hosts', () => {
  const { cwd, invoke } = explainFixture()

  put(
    cwd,
    'atlas.json',
    JSON.stringify({ schema: 2, packs: {}, scopes: { web: { packs: {} } } }),
  )

  put(cwd, 'AGENTS.md', '# Root\n')
  put(cwd, 'web/AGENTS.md', '# Configured\n')
  put(cwd, 'web/src/AGENTS.md', '# Unconfigured\n')
  const result = explanationJson(invoke(['explain', 'web/src', '--json']))

  for (const host of ['copilot', 'cursor', 'amp', 'goose', 'factory']) {
    expect(result.hosts.find(({ id }) => id === host)?.files).toContainEqual({
      path: 'web/src/AGENTS.md',
      bytes: 15,
      group: null,
      discovery: 'automatic',
    })
  }

  expect(
    result.hosts
      .find(({ id }) => id === 'zed')
      ?.files.map(({ path, discovery }) => [path, discovery]),
  ).toEqual([
    ['AGENTS.md', 'automatic'],
    ['web/AGENTS.md', 'manual'],
  ])

  expect(invoke(['explain', 'web/src', '--host', 'zed']).stdout).toContain(
    'manual read',
  )
})
