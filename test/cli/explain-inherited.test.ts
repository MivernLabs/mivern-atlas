import { chmodSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { removeFixtures } from '../support/cli.ts'
import { explainFixture, explanationJson, put } from '../support/explain.ts'

afterEach(removeFixtures)

const manifest = JSON.stringify({
  schema: 2,
  packs: {},
  scopes: { app: { packs: {} } },
})

test('lists per-host ancestors in load order and counts them in the Codex budget', () => {
  const { cwd, home, invoke } = explainFixture()
  const project = join(cwd, 'packages', 'nested')
  mkdirSync(join(cwd, '.git'))
  put(project, 'atlas.json', manifest)
  put(cwd, 'AGENTS.md', 'é'.repeat(16_384))
  put(cwd, 'CLAUDE.md', 'Claude\n')
  put(cwd, 'CLAUDE.local.md', 'Local\n')
  put(cwd, 'GEMINI.md', 'Gemini\n')
  put(cwd, 'packages/AGENTS.override.md', 'Override\n')
  put(cwd, 'packages/AGENTS.md', 'Hidden\n')
  put(home, 'AGENTS.md', 'Outside Git\n')
  put(home, 'CLAUDE.md', 'Outside Git\n')
  put(project, 'AGENTS.md', 'Project\n')
  put(project, 'app/AGENTS.md', 'App\n')

  const args = [
    'explain',
    'app',
    '--host',
    'codex',
    '--host',
    'claude',
    '--host',
    'gemini',
    '--host',
    'zed',
  ]

  const result = explanationJson(invoke([...args, '--json'], project))
  const [codex, claude, gemini, zed] = result.hosts

  expect(result.schema).toBe(1)
  expect(result.folder).toBe('app')

  expect(codex?.inheritedGuidance).toEqual({
    files: [
      { path: '../../AGENTS.md', bytes: 32_768 },
      { path: '../AGENTS.override.md', bytes: 9 },
    ],
    bytes: 32_777,
  })

  expect(codex?.files.map(({ path }) => path)).toEqual([
    'AGENTS.md',
    'app/AGENTS.md',
  ])

  expect(codex?.budgets).toEqual([
    {
      limit: 32_768,
      bytes: 32_789,
      over: true,
      files: [
        '../../AGENTS.md',
        '../AGENTS.override.md',
        'AGENTS.md',
        'app/AGENTS.md',
      ],
    },
  ])

  expect(claude?.inheritedGuidance?.files.slice(-3)).toEqual([
    { path: '../../../CLAUDE.md', bytes: 12 },
    { path: '../../CLAUDE.md', bytes: 7 },
    { path: '../../CLAUDE.local.md', bytes: 6 },
  ])

  expect(gemini?.inheritedGuidance).toEqual({
    files: [{ path: '../../GEMINI.md', bytes: 7 }],
    bytes: 7,
  })

  expect(zed?.inheritedGuidance).toBeNull()

  const plain = invoke(args, project)
  expect(plain.code).toBe(0)
  expect(plain.stdout).toContain('Inherited guidance (32777 bytes)')
  expect(plain.stdout).toContain('../../AGENTS.md (32768 bytes)')

  expect(plain.stdout).toContain(
    'Atlas does not know where this host loads parent guidance.',
  )
})

test('reports an empty chain outside Git and when the Atlas project is the Git root', () => {
  const { cwd, home, invoke } = explainFixture()
  put(cwd, 'atlas.json', manifest)
  put(home, 'AGENTS.md', 'Outside the project\n')
  put(cwd, 'app/AGENTS.md', 'App\n')

  const args = ['explain', 'app', '--host', 'codex']

  expect(
    explanationJson(invoke([...args, '--json'])).hosts[0]?.inheritedGuidance,
  ).toEqual({ files: [], bytes: 0 })

  mkdirSync(join(home, '.git'))
  put(cwd, '.git', 'gitdir: ../.git/worktrees/nested\n')
  const project = explanationJson(invoke([...args, '--json']))
  expect(project.hosts[0]?.inheritedGuidance).toEqual({ files: [], bytes: 0 })
  expect(invoke(args).stdout).not.toContain('Inherited guidance')
})

test('uses repository and home boundaries for the other documented hosts', () => {
  const { cwd, home, invoke } = explainFixture()
  const project = join(cwd, 'nested')
  mkdirSync(join(cwd, '.git'))
  put(project, 'atlas.json', manifest)
  put(cwd, 'AGENTS.md', 'Repo\n')
  put(cwd, 'CLAUDE.md', 'Claude\n')
  put(cwd, '.goosehints', 'Hints\n')
  put(cwd, '.agents/GEMINI.md', 'Gemini\n')
  put(cwd, '.factory/AGENTS.md', 'Droid\n')
  put(cwd, '.github/copilot-instructions.md', 'Copilot\n')
  put(home, 'AGENTS.md', 'Home\n')

  const expected = {
    opencode: ['../AGENTS.md', '../../AGENTS.md'],
    antigravity: ['../AGENTS.md', '../.agents/GEMINI.md'],
    copilot: [
      '../.github/copilot-instructions.md',
      '../AGENTS.md',
      '../CLAUDE.md',
    ],
    amp: ['../../AGENTS.md', '../AGENTS.md'],
    goose: ['../.goosehints', '../AGENTS.md'],
    factory: ['../AGENTS.md', '../CLAUDE.md', '../.factory/AGENTS.md'],
    muse: ['../AGENTS.md'],
  }

  const args = Object.keys(expected).flatMap((host) => ['--host', host])

  const result = explanationJson(
    invoke(['explain', ...args, '--json'], project),
  )

  expect(
    Object.fromEntries(
      result.hosts.map(({ id, inheritedGuidance }) => [
        id,
        inheritedGuidance?.files.map(({ path }) => path),
      ]),
    ),
  ).toEqual(expected)
})

test('honors Codex user-configured markers and fallback filenames', () => {
  const { cwd, home, invoke } = explainFixture()
  put(cwd, 'atlas.json', manifest)
  put(home, '.project-root', '')
  put(home, 'TEAM.md', 'Team\n')

  put(
    home,
    '.codex/config.toml',
    `project_root_markers = [".project-root"]\nproject_doc_fallback_filenames = ["../unsafe.md", "TEAM.md"]\n`,
  )

  const args = ['explain', '--host', 'codex', '--json']

  expect(explanationJson(invoke(args)).hosts[0]?.inheritedGuidance).toEqual({
    files: [{ path: '../TEAM.md', bytes: 5 }],
    bytes: 5,
  })

  put(home, '.codex/config.toml', 'project_root_markers = []\n')
  mkdirSync(join(home, '.git'))
  put(home, 'AGENTS.md', 'Skipped\n')

  expect(explanationJson(invoke(args)).hosts[0]?.inheritedGuidance).toEqual({
    files: [],
    bytes: 0,
  })
})

test('uses workspace Gemini filenames with the user-configured boundary marker', () => {
  const { cwd, home, invoke } = explainFixture()
  put(cwd, 'atlas.json', manifest)
  put(home, '.project-root', '')
  put(home, 'GEMINI.md', 'Default\n')
  put(home, 'TEAM.md', 'Team\n')

  put(
    home,
    '.gemini/settings.json',
    JSON.stringify({ context: { memoryBoundaryMarkers: ['.project-root'] } }),
  )

  put(
    cwd,
    '.gemini/settings.json',
    JSON.stringify({ context: { fileName: 'TEAM.md' } }),
  )

  const host = explanationJson(
    invoke(['explain', '--host', 'gemini', '--json']),
  ).hosts[0]

  expect(host?.inheritedGuidance).toEqual({
    files: [{ path: '../TEAM.md', bytes: 5 }],
    bytes: 5,
  })
})

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'reports an unreadable ancestor and continues with the remaining files',
  () => {
    const { cwd, home, invoke } = explainFixture()
    mkdirSync(join(home, '.git'))
    put(cwd, 'atlas.json', manifest)
    put(home, 'AGENTS.override.md', 'Unreadable\n')
    put(home, 'AGENTS.md', 'Readable\n')
    const path = join(home, 'AGENTS.override.md')
    chmodSync(path, 0o000)

    try {
      const host = explanationJson(
        invoke(['explain', '--host', 'codex', '--json']),
      ).hosts[0]

      expect(host?.diagnostics).toContainEqual({
        path: '../AGENTS.override.md',
        message: 'Could not read the guidance file.',
      })

      expect(host?.inheritedGuidance?.files).toEqual([
        { path: '../AGENTS.md', bytes: 9 },
      ])
    } finally {
      chmodSync(path, 0o600)
    }
  },
)

test.skipIf(process.platform === 'win32')(
  'does not count a link outside the ancestor walk',
  () => {
    const { cwd, home, invoke } = explainFixture()
    mkdirSync(join(home, '.git'))
    put(cwd, 'atlas.json', manifest)
    put(home, 'sibling/instructions.md', 'Outside the walk\n')
    symlinkSync('sibling/instructions.md', join(home, 'AGENTS.md'))

    const host = explanationJson(
      invoke(['explain', '--host', 'codex', '--json']),
    ).hosts[0]

    expect(host?.inheritedGuidance).toEqual({ files: [], bytes: 0 })

    expect(host?.diagnostics).toContainEqual({
      path: '../AGENTS.md',
      message: 'The guidance path leaves its parent folder.',
    })
  },
)
