import { chmodSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { preview } from '../support/budget-preview.ts'
import { fixture, removeFixtures } from '../support/cli.ts'
import { explainFixture, put } from '../support/explain.ts'

afterEach(removeFixtures)

test('uses the selected Codex user config and skips untargeted Antigravity', () => {
  const { cwd, home, invoke } = explainFixture()
  expect(invoke(['init']).code).toBe(0)

  put(
    cwd,
    'atlas.json',
    JSON.stringify({ schema: 2, packs: {}, hosts: ['codex'] }),
  )

  put(cwd, '.atlas/rules/project.md', 'b'.repeat(33_000) + '\n')
  put(home, '.codex/config.toml', 'project_doc_max_bytes = 65536\n')
  put(cwd, '.codex/config.toml', 'project_doc_max_bytes = 10\n')
  put(home, '.codex/review.config.toml', 'project_doc_max_bytes = 20\n')
  const args = ['sync', '--dry-run', '--json']
  const high = preview(invoke(args))

  expect(high).toEqual([
    expect.objectContaining({
      host: 'codex',
      limit: 65_536,
      limitSource: 'user-config',
      over: false,
    }),
  ])

  expect(invoke(['sync']).code).toBe(0)
  expect(invoke(['doctor']).code).toBe(0)

  put(home, '.codex/config.toml', 'project_doc_max_bytes = 100\n')
  expect(invoke(['doctor']).code).toBe(1)

  for (const text of [
    '# No budget\n',
    'project_doc_max_bytes = -5\n',
    'project_doc_max_bytes = 20.0\n',
    'project_doc_max_bytes = "20"\n',
    'project_doc_max_bytes = [\n',
  ]) {
    put(home, '.codex/config.toml', text)

    expect(preview(invoke(args))[0]).toMatchObject({
      limit: 32_768,
      limitSource: 'default',
      over: true,
    })
  }
})

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'uses the default for an unreadable Codex user config',
  () => {
    const { cwd, home, invoke } = explainFixture()
    expect(invoke(['init']).code).toBe(0)

    put(
      cwd,
      'atlas.json',
      JSON.stringify({ schema: 2, packs: {}, hosts: ['codex'] }),
    )

    put(home, '.codex/config.toml', 'project_doc_max_bytes = 10\n')
    const config = join(home, '.codex/config.toml')
    chmodSync(config, 0o000)

    try {
      expect(preview(invoke(['sync', '--dry-run', '--json']))[0]).toMatchObject(
        {
          limit: 32_768,
          limitSource: 'default',
          over: false,
        },
      )
    } finally {
      chmodSync(config, 0o600)
    }
  },
)

test('uses CODEX_HOME and measures the same blank override as explain', () => {
  const { cwd, home, invoke } = explainFixture()
  expect(invoke(['init']).code).toBe(0)
  const codexHome = join(home, 'custom-codex')
  const env = { CODEX_HOME: codexHome }

  put(
    cwd,
    'atlas.json',
    JSON.stringify({ schema: 2, packs: {}, hosts: ['codex'] }),
  )

  put(home, '.codex/config.toml', 'project_doc_max_bytes = 32768\n')
  put(codexHome, 'config.toml', 'project_doc_max_bytes = 1\n')
  put(cwd, 'AGENTS.override.md', ' \t\n')
  const budget = preview(invoke(['sync', '--dry-run', '--json'], cwd, env))[0]

  expect(budget).toMatchObject({
    bytes: 0,
    limit: 1,
    limitSource: 'user-config',
    over: false,
    files: [{ path: 'AGENTS.override.md', bytes: 0 }],
  })

  const result = invoke(['explain', '--host', 'codex', '--json'], cwd, env)
  expect(result.code).toBe(0)

  expect(JSON.parse(result.stdout).hosts[0].budgets[0].bytes).toBe(
    budget?.bytes,
  )
})

test('warns once when Codex disables project instructions with a zero budget', () => {
  const { cwd, home, invoke } = explainFixture()

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      hosts: ['codex'],
      packs: {},
      scopes: { app: { packs: {} } },
    }),
  )

  put(cwd, 'app/index.ts', '')
  put(home, '.codex/config.toml', 'project_doc_max_bytes = 0\n')

  expect(invoke(['init']).code).toBe(0)
  const sync = invoke(['sync'])
  expect(sync.code).toBe(0)

  expect(sync.stderr).toContain(
    'Codex loads no project instructions with a 0-byte budget.',
  )

  expect(sync.stderr).toContain('~/.codex/config.toml')
  const budgets = preview(invoke(['sync', '--dry-run', '--json']))

  expect(budgets).toEqual([
    expect.objectContaining({
      status: 'disabled',
      bytes: 0,
      limit: 0,
      limitSource: 'user-config',
      over: false,
      files: [],
      largestSections: [],
    }),
  ])

  const doctor = invoke(['doctor', '--json'])
  expect(doctor.code).toBe(0)

  expect(JSON.parse(doctor.stdout)).toContainEqual(
    expect.objectContaining({
      level: 'warn',
      message: 'Codex loads no project instructions with a 0-byte budget.',
      next: [
        'Atlas checked ~/.codex/config.toml. project_doc_max_bytes is set to 0.',
      ],
    }),
  )
})

test('reports an oversized Codex config integer once for all scopes', () => {
  const { cwd, invoke } = explainFixture()
  const configHome = fixture()
  const env = { CODEX_HOME: configHome }
  const config = '.codex/config.toml'

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      hosts: ['codex'],
      packs: {},
      scopes: { app: { packs: {} } },
    }),
  )

  put(cwd, 'app/index.ts', '')
  expect(invoke(['init']).code).toBe(0)
  put(configHome, 'config.toml', 'project_doc_max_bytes = 9007199254740992\n')

  const budgets = preview(invoke(['sync', '--dry-run', '--json'], cwd, env))
  expect(budgets.map(({ limit }) => limit)).toEqual([32_768, 32_768])

  expect(budgets.flatMap(({ diagnostics }) => diagnostics)).toEqual([
    {
      path: join(configHome, 'config.toml').replaceAll('\\', '/'),
      message: expect.stringContaining('integer outside JavaScript'),
    },
  ])

  expect(invoke(['sync'], cwd, env).code).toBe(0)

  const doctor = invoke(['doctor'], cwd, env)
  expect(doctor.code).toBe(0)
  expect(doctor.stdout.match(/integer outside JavaScript/g)).toHaveLength(1)
  expect(doctor.stdout).not.toContain(config)
})

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'shows inherited Codex diagnostics even when an unreadable selection stops the chain',
  () => {
    const { cwd, home, invoke } = explainFixture()

    put(
      cwd,
      'atlas.json',
      JSON.stringify({ schema: 2, packs: {}, hosts: ['codex'] }),
    )

    expect(invoke(['init']).code).toBe(0)
    expect(invoke(['sync']).code).toBe(0)
    mkdirSync(join(home, '.git'))
    symlinkSync(join(home, 'missing.md'), join(home, 'AGENTS.override.md'))
    put(home, 'AGENTS.md', 'Parent guidance.\n')

    const path = join(home, 'AGENTS.md')
    chmodSync(path, 0o000)

    try {
      const budgets = preview(invoke(['sync', '--dry-run', '--json']))

      expect(budgets).toEqual([
        expect.objectContaining({
          status: 'unreadable',
          files: [],
          diagnostics: expect.arrayContaining([
            {
              path: '../AGENTS.override.md',
              message: 'The guidance link has no target.',
            },
            {
              path: '../AGENTS.md',
              message: expect.stringContaining(
                'Codex loads no project instructions',
              ),
            },
          ]),
        }),
      ])

      const doctor = invoke(['doctor', '--json'])
      expect(doctor.code).toBe(0)

      expect(JSON.parse(doctor.stdout)).toContainEqual(
        expect.objectContaining({
          level: 'warn',
          message: expect.stringContaining(
            'Atlas could not measure the Codex guidance chain',
          ),
          next: expect.arrayContaining([
            'Atlas checked ../AGENTS.override.md. The guidance link has no target.',
          ]),
        }),
      )
    } finally {
      chmodSync(path, 0o600)
    }
  },
)

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'doctor still reports the Codex budget when unreadable managed guidance stops planning',
  () => {
    const { cwd, invoke } = explainFixture()

    put(
      cwd,
      'atlas.json',
      JSON.stringify({ schema: 2, packs: {}, hosts: ['codex'] }),
    )

    expect(invoke(['init']).code).toBe(0)
    expect(invoke(['sync']).code).toBe(0)
    const path = join(cwd, 'AGENTS.md')
    chmodSync(path, 0o000)

    try {
      const doctor = invoke(['doctor', '--json'])
      expect(doctor.code).toBe(1)

      expect(JSON.parse(doctor.stdout)).toContainEqual(
        expect.objectContaining({
          file: 'AGENTS.md',
          level: 'warn',
          message: expect.stringContaining(
            'Atlas could not measure the Codex guidance chain.',
          ),
          next: expect.arrayContaining([
            'Atlas checked AGENTS.md. Atlas could not read the guidance file. Codex loads no project instructions when it cannot read a selected file.',
          ]),
        }),
      )
    } finally {
      chmodSync(path, 0o600)
    }
  },
)

test('labels a Codex config under a linked user home with a tilde', () => {
  const { cwd, home, invoke } = explainFixture()
  const link = join(fixture(), 'linked-home')
  symlinkSync(home, link, 'junction')

  put(
    cwd,
    'atlas.json',
    JSON.stringify({ schema: 2, packs: {}, hosts: ['codex'] }),
  )

  put(home, '.codex/config.toml', 'project_doc_max_bytes = 0\n')
  const env = { HOME: link, USERPROFILE: link }

  expect(invoke(['init'], cwd, env).code).toBe(0)

  expect(
    preview(invoke(['sync', '--dry-run', '--json'], cwd, env))[0]?.diagnostics,
  ).toContainEqual({
    path: '~/.codex/config.toml',
    message: 'project_doc_max_bytes is set to 0.',
  })
})

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'doctor escapes control characters and reports an unreadable Codex path once',
  () => {
    const { cwd, home, invoke } = explainFixture()
    const name = 'ARCHIVE\u0007.md'
    const inherited = join(home, name)
    const local = join(cwd, 'AGENTS.md')

    put(
      cwd,
      'atlas.json',
      JSON.stringify({ schema: 2, packs: {}, hosts: ['codex'] }),
    )

    put(home, '.git/HEAD', 'ref: refs/heads/main\n')
    put(home, name, 'Inherited guidance.\n')

    put(
      home,
      '.codex/config.toml',
      `project_doc_fallback_filenames = [${JSON.stringify(name)}]\n`,
    )

    expect(invoke(['init']).code).toBe(0)
    expect(invoke(['sync']).code).toBe(0)
    chmodSync(inherited, 0o000)
    chmodSync(local, 0o000)

    try {
      const doctor = invoke(['doctor', '--json'])
      expect(doctor.code).toBe(1)

      expect(JSON.parse(doctor.stdout)).toContainEqual(
        expect.objectContaining({
          file: 'AGENTS.md',
          level: 'warn',
          message: 'Atlas could not measure the Codex guidance chain.',
          next: [
            'Atlas checked ../ARCHIVE\\u0007.md. Atlas could not read the guidance file. Codex loads no project instructions when it cannot read a selected file.',
          ],
        }),
      )
    } finally {
      chmodSync(inherited, 0o600)
      chmodSync(local, 0o600)
    }
  },
)
