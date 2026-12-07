import { chmodSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { folderCase } from '../../src/files/index.ts'
import { fixtureOutsideHome, removeFixtures } from '../support/cli.ts'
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
  'reports that an unreadable Codex ancestor prevents project instructions from loading',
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
        message: 'Atlas could not read the guidance file.',
      })

      expect(host?.inheritedGuidance).toEqual({ files: [], bytes: 0 })

      expect(host?.diagnostics).toContainEqual({
        path: '../AGENTS.override.md',
        message:
          'Codex loads no project instructions when it cannot read a selected file.',
      })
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
      message: 'The guidance link points to another folder.',
    })
  },
)

test('first regular Codex candidates win even when empty or whitespace only', () => {
  const { cwd, home, invoke } = explainFixture()
  mkdirSync(join(home, '.git'))
  put(cwd, 'atlas.json', manifest)
  put(cwd, 'app/TEAM.md', 'Scoped fallback\n')
  put(home, 'AGENTS.override.md', '')
  put(home, 'AGENTS.md', 'Hidden ancestor\n')
  put(cwd, 'AGENTS.override.md', ' \n\t')
  put(cwd, 'AGENTS.md', 'Hidden project file\n')

  put(
    home,
    '.codex/config.toml',
    'project_doc_fallback_filenames = ["TEAM.md"]\n',
  )

  const host = explanationJson(
    invoke(['explain', 'app', '--host', 'codex', '--json']),
  ).hosts[0]

  expect(host?.inheritedGuidance).toEqual({
    files: [{ path: '../AGENTS.override.md', bytes: 0 }],
    bytes: 0,
  })

  expect(host?.files.map(({ path, bytes }) => ({ path, bytes }))).toEqual([
    { path: 'AGENTS.override.md', bytes: 0 },
    { path: 'app/TEAM.md', bytes: 16 },
  ])

  expect(host?.budgets[0]?.bytes).toBe(16)
})

test('reports invalid Codex settings and uses the matching default', () => {
  const { cwd, home, invoke } = explainFixture()
  mkdirSync(join(home, '.git'))
  put(home, 'AGENTS.md', 'Ancestor\n')
  put(cwd, 'atlas.json', manifest)
  const args = ['explain', '--host', 'codex', '--json']

  for (const [text, diagnostic, count] of [
    ['project_root_markers = [\n', 'Atlas uses .git', 1],
    [
      'project_root_markers = 44\nproject_doc_fallback_filenames = false\n',
      'project_root_markers must contain strings',
      1,
    ],
    [
      'project_root_markers = ["../unsafe"]\n',
      'uses the working directory as the root',
      0,
    ],
  ] as const) {
    put(home, '.codex/config.toml', text)
    const host = explanationJson(invoke(args)).hosts[0]

    expect(host?.inheritedGuidance?.files).toHaveLength(count)

    expect(host?.diagnostics).toContainEqual(
      expect.objectContaining({
        path: '../.codex/config.toml',
        message: expect.stringContaining(diagnostic),
      }),
    )
  }

  expect(explanationJson(invoke(args)).hosts[0]?.files).toEqual([])
})

test('Gemini uses the named home and Atlas root JSON with comments', () => {
  const { cwd, home, invoke } = explainFixture()
  const geminiHome = join(home, 'alternate')
  put(cwd, 'atlas.json', manifest)
  put(home, '.project-root', '')
  put(home, 'TEAM.md', 'Team\n')
  put(home, 'ROOT.md', 'Root\n')
  put(home, '.gemini/settings.json', '{"context":{"memoryBoundaryMarkers":[]}}')

  put(
    geminiHome,
    '.gemini/settings.json',
    '{ /* boundary */ "context": {"memoryBoundaryMarkers": [".project-root"]} }\n',
  )

  put(
    cwd,
    '.gemini/settings.json',
    '// Root settings\n{"context":{"fileName":"ROOT.md"}}',
  )

  put(cwd, 'app/.gemini/settings.json', '{"context":{"fileName":"TEAM.md"}}')

  const host = explanationJson(
    invoke(['explain', 'app', '--host', 'gemini', '--json'], cwd, {
      GEMINI_CLI_HOME: geminiHome,
    }),
  ).hosts[0]

  expect(host?.inheritedGuidance?.files).toEqual([
    { path: '../ROOT.md', bytes: 5 },
  ])

  expect(host?.diagnostics).toEqual([])
})

test('Gemini falls back to GEMINI.md for empty filenames and reports invalid settings', () => {
  const { cwd, home, invoke } = explainFixture()
  mkdirSync(join(home, '.git'))
  put(cwd, 'atlas.json', manifest)
  put(home, 'GEMINI.md', 'Default\n')
  const args = ['explain', '--host', 'gemini', '--json']

  for (const fileName of ['', [], [' ']]) {
    put(cwd, '.gemini/settings.json', JSON.stringify({ context: { fileName } }))
    const host = explanationJson(invoke(args)).hosts[0]

    expect(host?.inheritedGuidance?.files).toEqual([
      { path: '../GEMINI.md', bytes: 8 },
    ])
  }

  for (const [text, message] of [
    [
      '{"context": {"fileName": 4, "memoryBoundaryMarkers": false}}',
      'context.fileName must be a string or an array of strings',
    ],
    ['{"context": false}', 'Gemini context must be an object'],
    ['{"context":', 'Atlas could not use the host settings file'],
  ] as const) {
    put(cwd, '.gemini/settings.json', text)
    const host = explanationJson(invoke(args)).hosts[0]

    expect(host?.inheritedGuidance?.files).toEqual([
      { path: '../GEMINI.md', bytes: 8 },
    ])

    expect(host?.diagnostics).toContainEqual(
      expect.objectContaining({
        path: '.gemini/settings.json',
        message: expect.stringContaining(message),
      }),
    )
  }

  put(home, 'system-settings.json', '{"context":{"fileName":"IGNORED.md"}}')
  const system = explanationJson(invoke(args)).hosts[0]

  expect(system?.diagnostics).toContainEqual(
    expect.objectContaining({
      path: '../system-settings.json',
      message: expect.stringContaining(
        'could not verify Gemini system settings',
      ),
    }),
  )
})

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'reports the default when a Codex or Gemini settings file is unreadable',
  () => {
    const { cwd, home, invoke } = explainFixture()
    put(cwd, 'atlas.json', manifest)

    for (const [host, file, body, fallback] of [
      [
        'codex',
        '.codex/config.toml',
        'project_root_markers = []\n',
        'Atlas uses .git',
      ],
      [
        'gemini',
        '.gemini/settings.json',
        '{"context":{"fileName":"OTHER.md"}}',
        'GEMINI.md and .git',
      ],
    ] as const) {
      put(home, file, body)
      const path = join(home, file)
      chmodSync(path, 0o000)

      try {
        const explained = explanationJson(
          invoke(['explain', '--host', host, '--json']),
        ).hosts[0]

        expect(explained?.diagnostics).toContainEqual(
          expect.objectContaining({
            path: '../' + file,
            message: expect.stringContaining(fallback),
          }),
        )
      } finally {
        chmodSync(path, 0o600)
      }
    }
  },
)

test('ancestor Claude instructions suppress default project AGENTS.md but leave explicit imports', () => {
  const { cwd, home, invoke } = explainFixture()
  put(cwd, 'atlas.json', manifest)
  put(cwd, 'AGENTS.md', 'Project\n')
  put(cwd, 'app/AGENTS.md', 'Scoped\n')
  put(cwd, 'app/CLAUDE.local.md', '@AGENTS.md\n')
  put(home, 'CLAUDE.md', '@AGENTS.md\n')
  put(home, 'AGENTS.md', 'Parent import target\n')

  const host = explanationJson(
    invoke(['explain', 'app', '--host', 'claude', '--json']),
  ).hosts[0]

  expect(host?.inheritedGuidance?.files).toContainEqual({
    path: '../CLAUDE.md',
    bytes: 11,
  })

  expect(host?.inheritedGuidance?.files).not.toContainEqual({
    path: '../AGENTS.md',
    bytes: 21,
  })

  expect(host?.files.map(({ path }) => path)).toEqual([
    'app/CLAUDE.local.md',
    'app/AGENTS.md',
  ])
})

test('reports Antigravity files from all documented context folders', () => {
  const { cwd, home, invoke } = explainFixture()
  mkdirSync(join(home, '.git'))
  put(cwd, 'atlas.json', manifest)
  const directories = ['.agents', '.agent', '_agents', '_agent']

  for (const directory of directories)
    put(home, directory + '/GEMINI.md', 'One\n')

  const host = explanationJson(
    invoke(['explain', '--host', 'antigravity', '--json']),
  ).hosts[0]

  expect(host?.inheritedGuidance?.files.map(({ path }) => path)).toEqual(
    directories.map((directory) => '../' + directory + '/GEMINI.md'),
  )
})

test.skipIf(process.platform === 'win32')(
  'reports a dangling ancestor link as a missing target',
  () => {
    const { cwd, home, invoke } = explainFixture()
    mkdirSync(join(home, '.git'))
    put(cwd, 'atlas.json', manifest)
    symlinkSync('missing', join(home, 'AGENTS.override.md'))
    put(home, 'AGENTS.md', 'Parent\n')

    const host = explanationJson(
      invoke(['explain', '--host', 'codex', '--json']),
    ).hosts[0]

    expect(host?.diagnostics).toContainEqual({
      path: '../AGENTS.override.md',
      message: 'The guidance link has no target.',
    })

    expect(host?.inheritedGuidance?.files).toEqual([
      { path: '../AGENTS.md', bytes: 7 },
    ])
  },
)

const caseSensitive = (() => {
  const probe = fixtureOutsideHome()

  try {
    put(probe, 'CaSe-PrObE', '')

    return folderCase(probe)?.folds !== true
  } finally {
    rmSync(probe, { recursive: true })
  }
})()

test.skipIf(caseSensitive)(
  'accepts case aliases and counts each Factory instruction once',
  () => {
    const { home, invoke } = explainFixture()
    const repository = join(home, 'repo')
    const project = join(repository, 'nested')
    put(project, 'atlas.json', manifest)
    mkdirSync(join(repository, '.git'))
    put(repository, '.Claude/CLAUDE.md', 'Claude\n')
    put(repository, '.Agents/GEMINI.md', 'Antigravity\n')
    put(repository, 'AGENTS.md', 'Factory\n')

    const result = explanationJson(
      invoke(
        [
          'explain',
          '--host',
          'claude',
          '--host',
          'antigravity',
          '--host',
          'factory',
          '--json',
        ],
        project,
      ),
    )

    expect(result.hosts[0]?.inheritedGuidance?.files).toContainEqual({
      path: '../.claude/CLAUDE.md',
      bytes: 7,
    })

    expect(result.hosts[1]?.inheritedGuidance?.files).toContainEqual({
      path: '../.agents/GEMINI.md',
      bytes: 12,
    })

    expect(result.hosts[2]?.inheritedGuidance?.files).toEqual([
      { path: '../AGENTS.md', bytes: 8 },
    ])
  },
)

test.skipIf(caseSensitive)(
  'stops Amp at the home folder when the home uses another spelling',
  () => {
    const { home, invoke } = explainFixture()
    const nestedHome = join(home, 'homeAlias')
    const project = join(nestedHome, 'project')

    const spelledHome = join(
      dirname(nestedHome),
      basename(nestedHome).toUpperCase(),
    )

    put(project, 'atlas.json', manifest)
    put(home, 'AGENTS.md', 'Above home\n')
    put(nestedHome, 'AGENTS.md', 'Home\n')

    const host = explanationJson(
      invoke(['explain', '--host', 'amp', '--json'], project, {
        HOME: spelledHome,
        USERPROFILE: spelledHome,
      }),
    ).hosts[0]

    expect(host?.inheritedGuidance?.files).toEqual([
      { path: '../AGENTS.md', bytes: 5 },
    ])
  },
)
