import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { folderCase } from '../../src/files/index.ts'
import { removeFixtures } from '../support/cli.ts'
import { explainFixture, explanationJson, put } from '../support/explain.ts'

afterEach(removeFixtures)

const manifest = JSON.stringify({ schema: 2, packs: {} })
const args = ['explain', '--host', 'gemini', '--json']

test.skipIf(process.platform === 'win32')(
  'follows Gemini settings links and reports why a settings file is unreadable',
  () => {
    const { cwd, home, invoke } = explainFixture()
    put(cwd, 'atlas.json', manifest)
    mkdirSync(join(home, '.git'))
    put(home, 'TEAM.md', 'Team file\n')
    put(home, 'shared/settings.json', '{"context":{"fileName":"TEAM.md"}}')
    mkdirSync(join(home, 'workspace-settings'))

    symlinkSync(
      '../shared/settings.json',
      join(home, 'workspace-settings/settings.json'),
    )

    symlinkSync('../workspace-settings', join(cwd, '.gemini'))

    expect(
      explanationJson(invoke(args)).hosts[0]?.inheritedGuidance?.files,
    ).toEqual([{ path: '../TEAM.md', bytes: 10 }])

    const another = join(home, 'broken')
    put(another, 'atlas.json', manifest)
    mkdirSync(join(another, '.gemini'))
    symlinkSync('absent.json', join(another, '.gemini/settings.json'))

    expect(
      explanationJson(invoke(args, another)).hosts[0]?.diagnostics,
    ).toContainEqual({
      path: '.gemini/settings.json',
      message: expect.stringContaining('The settings link has no target.'),
    })
  },
)

test('diagnoses unsafe Gemini names and markers and deduplicates aliases on a case-folded volume', () => {
  const { cwd, home, invoke } = explainFixture()
  put(cwd, 'atlas.json', manifest)
  mkdirSync(join(home, '.git'))
  put(home, 'GEMINI.md', 'Default\n')
  put(home, 'TEAM.md', 'Team\n')

  put(
    cwd,
    '.gemini/settings.json',
    JSON.stringify({
      context: {
        fileName: ['../OUTSIDE.md'],
        memoryBoundaryMarkers: ['../../other'],
      },
    }),
  )

  const rejected = explanationJson(invoke(args)).hosts[0]
  expect(rejected?.inheritedGuidance?.files).toEqual([])

  expect(rejected?.diagnostics).toEqual([
    {
      path: '.gemini/settings.json',
      message: expect.stringContaining('uses GEMINI.md'),
    },
    {
      path: '.gemini/settings.json',
      message: expect.stringContaining(
        'uses the working directory as the root',
      ),
    },
  ])

  put(
    cwd,
    '.gemini/settings.json',
    JSON.stringify({
      context: { fileName: ['TEAM.md', 'team.md'] },
    }),
  )

  const host = explanationJson(invoke(args)).hosts[0]

  expect(host?.inheritedGuidance?.files).toEqual([
    { path: '../TEAM.md', bytes: 5 },
  ])

  if (folderCase(home)?.folds) {
    expect(host?.inheritedGuidance?.bytes).toBe(5)
  }
})

test('treats regular files in place of host settings directories as absent', () => {
  const { cwd, home, invoke } = explainFixture()
  put(cwd, 'atlas.json', manifest)
  mkdirSync(join(home, '.git'))
  put(cwd, '.gemini', 'This is a file.\n')
  put(home, '.codex', 'This is a file.\n')
  put(home, 'GEMINI.md', 'Default guidance.\n')
  put(home, 'AGENTS.md', 'Default guidance.\n')

  const gemini = explanationJson(invoke(args)).hosts[0]
  expect(gemini?.diagnostics).toEqual([])

  expect(gemini?.inheritedGuidance?.files.map(({ path }) => path)).toEqual([
    '../GEMINI.md',
  ])

  const codex = explanationJson(
    invoke(['explain', '--host', 'codex', '--json']),
  ).hosts[0]

  expect(codex?.diagnostics).toEqual([])
  expect(codex?.budgets[0]?.files).toEqual(['../AGENTS.md'])
})
