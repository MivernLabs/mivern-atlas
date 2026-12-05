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
    ['zed', [['.rules', 'automatic']]],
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
