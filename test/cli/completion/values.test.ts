import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { hosts } from '../../../src/hosts/index.ts'
import { takeLock } from '../../../src/files/index.ts'
import { guidanceDigest, writeCachedPack } from '../../../src/lock/index.ts'
import { childEnvironment, cliSupport } from '../../support/index.ts'

const { cli, fixture, removeFixtures } = cliSupport

afterEach(removeFixtures)

function run(
  cwd: string,
  args: string[],
  options: { preload?: string; home?: string } = {},
) {
  const { preload, home = cwd } = options

  const result = Bun.spawnSync(
    [
      process.execPath,
      ...(preload ? ['--preload', preload] : []),
      cli,
      'complete',
      '--',
      ...args,
    ],
    {
      cwd,
      env: childEnvironment({
        HOME: home,
        USERPROFILE: home,
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0',
      }),
      timeout: 5000,
    },
  )

  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  }
}

function candidates(
  cwd: string,
  args: string[],
  options?: Parameters<typeof run>[2],
): Record<string, string> {
  const result = run(cwd, args, options)

  expect(result.code).toBe(0)
  expect(result.stderr).toBe('')
  expect(result.stdout).toMatch(/:[46]\n$/)

  return Object.fromEntries(
    result.stdout
      .split('\n')
      .slice(0, -2)
      .map((line) => line.split('\t')),
  )
}

function project() {
  const cwd = fixture()
  const commit = 'a'.repeat(40)
  const markdown = '# Remote cached pack\n\nCached description.\n'

  const remote = {
    version: '1.3.0',
    source: 'github:acme/packs:',
    commit,
    sha256: guidanceDigest(markdown),
  }

  const cache = join(cwd, '.atlas', 'cache')

  mkdirSync(join(cwd, '.atlas'))
  writeCachedPack(cache, remote, markdown)

  writeFileSync(
    join(cwd, 'atlas.lock.json'),
    JSON.stringify({
      schema: 1,
      packs: { 'remote/cached': remote },
      scopes: {
        'apps/web': {
          packs: {
            'remote/lock-only': {
              ...remote,
              version: '2.0.0',
              sha256: 'b'.repeat(64),
            },
          },
        },
      },
    }),
  )

  writeFileSync(
    join(cwd, 'atlas.json'),
    JSON.stringify({
      schema: 2,
      packs: {
        core: '1.2.0',
        'team/review': { version: '2.0.0', sha256: 'c'.repeat(64) },
      },
      scopes: {
        'apps/web': { packs: { react: '1.0.0' } },
        'apps/mobile client': { packs: {} },
      },
      sources: {
        remote: { repo: 'acme/packs', ref: commit },
        team: './catalog',
      },
    }),
  )

  for (const name of ['review', 'plain']) {
    const folder = join(cwd, 'catalog', name)

    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, '1.0.0.md'), '# Legacy\n')

    writeFileSync(
      join(folder, '2.0.0.json'),
      JSON.stringify({
        schema: 1,
        name,
        version: '2.0.0',
        description: `Local ${name} description.`,
        resources: [
          {
            kind: name === 'review' ? 'skill' : 'instructions',
            path: 'pack.md',
          },
        ],
      }),
    )
  }

  return cwd
}

test('completes bundled, local and GitHub names, source prefixes and exact versions', () => {
  const cwd = project()

  expect(candidates(cwd, ['add', 'rea'])).toEqual({
    react: expect.stringContaining('React'),
    'react-type-based': expect.stringContaining('React'),
  })

  expect(candidates(cwd, ['add', 'core@'])).toMatchObject({
    'core@1.0.0': expect.any(String),
    'core@1.2.0': expect.any(String),
  })

  expect(candidates(cwd, ['add', 'te'])).toEqual({
    'team/': 'Catalog source',
    'team/plain': 'Local plain description.',
    'team/review': 'Local review description.',
  })

  expect(candidates(cwd, ['add', 'team/review@'])).toEqual({
    'team/review@1.0.0': 'Legacy',
    'team/review@2.0.0': 'Local review description.',
  })

  expect(candidates(cwd, ['add', 'core', 'remote/'])).toMatchObject({
    'remote/cached': 'Cached description.',
    'remote/lock-only': '',
  })

  expect(candidates(cwd, ['add', 'remote/lock-only@'])).toEqual({
    'remote/lock-only@2.0.0': '',
  })

  expect(candidates(cwd, ['add', 'remote/cached@1.'])).toEqual({
    'remote/cached@1.3.0': 'Cached description.',
  })

  expect(candidates(cwd, ['add', 'remote/cached', 'remote/c'])).toEqual({})
})

test('completes update and remove in the same scope each command reads', () => {
  const cwd = project()
  const home = fixture()

  mkdirSync(join(home, '.atlas'))

  writeFileSync(
    join(home, '.atlas', 'atlas.json'),
    '{"schema":1,"packs":{"rails":"1.1.0"}}',
  )

  expect(Object.keys(candidates(cwd, ['remove', ''])).sort()).toEqual([
    'core',
    'team/review',
  ])

  expect(Object.keys(candidates(cwd, ['update', ''])).sort()).toEqual([
    'core',
    'react',
    'team/review',
  ])

  expect(candidates(cwd, ['remove', '--path', 'apps/web', ''])).toEqual({
    react: expect.any(String),
  })

  expect(candidates(cwd, ['update', '--path=apps/web', ''])).toEqual({
    react: expect.any(String),
  })

  expect(
    candidates(cwd, ['update', '--scope', 'user', '--home', home, '']),
  ).toEqual({ rails: expect.any(String) })

  expect(candidates(cwd, ['remove', '--scope=user', ''], { home })).toEqual({
    rails: expect.any(String),
  })
})

test('completes configured paths, host identifiers and profile scopes', () => {
  const cwd = project()

  const paths = {
    'apps/mobile client': 'Project scope',
    'apps/web': 'Project scope',
  }

  expect(candidates(cwd, ['rules', '--path', 'apps/'])).toEqual(paths)
  expect(candidates(cwd, ['update', '--path=apps/'])).toEqual(paths)
  expect(candidates(cwd, ['scope', 'remove', 'apps/'])).toEqual(paths)

  expect(candidates(cwd, ['skill', 'add', 'react', '--host', ''])).toEqual({
    all: 'All hosts',
    ...Object.fromEntries(hosts.map(({ id, name }) => [id, name])),
  })

  expect(candidates(cwd, ['packs', '--scope', ''])).toEqual({
    project: 'Current project',
    user: 'Personal profile',
  })

  expect(candidates(cwd, ['skill', 'remove', '--host=cod'])).toEqual({
    codex: 'Codex',
  })
})

test('completes only pack versions with known skill resources', () => {
  const cwd = project()

  expect(candidates(cwd, ['skill', 'add', 'rea'])).toEqual({
    react: expect.any(String),
    'react-type-based': expect.any(String),
  })

  expect(candidates(cwd, ['skill', 'add', 'core'])).toEqual({})

  expect(candidates(cwd, ['skill', 'add', 'team/'])).toEqual({
    'team/review': 'Local review description.',
  })

  expect(candidates(cwd, ['skill', 'add', 'team/review@'])).toEqual({
    'team/review@2.0.0': 'Local review description.',
  })
})

test('stays silent on missing or unreadable inputs and invalid JSON', () => {
  const cwd = fixture()
  const empty = { code: 0, stdout: '', stderr: '' }

  expect(run(cwd, ['remove', ''])).toEqual(empty)
  mkdirSync(join(cwd, 'atlas.json'))
  expect(run(cwd, ['add', ''])).toEqual(empty)

  const invalid = fixture()

  writeFileSync(join(invalid, 'atlas.json'), '{bad')
  expect(run(invalid, ['add', ''])).toEqual(empty)

  writeFileSync(
    join(invalid, 'atlas.json'),
    '{"schema":2,"packs":{},"sources":{"team":"./missing"}}',
  )

  expect(run(invalid, ['add', 'team/'])).toEqual(empty)

  const configured = project()

  writeFileSync(join(configured, 'atlas.lock.json'), '{bad')
  expect(run(configured, ['add', 'remote/'])).toEqual(empty)
  writeFileSync(join(configured, 'catalog', 'review', '2.0.0.json'), '{bad')
  expect(run(configured, ['add', 'team/'])).toEqual(empty)
})

test('makes zero fetches and completes while a write lock is held without changing any files', () => {
  const cwd = project()
  const preload = join(cwd, 'fetch-preload.ts')

  writeFileSync(
    preload,
    [
      'let fetches = 0',
      'globalThis.fetch = () => { fetches++; throw new Error("Unexpected fetch") }',
      'process.on("exit", () => { if (fetches !== 0) process.exitCode = 99 })',
    ].join('\n'),
  )

  const lock = takeLock(
    join(cwd, '.atlas', '.write-lock'),
    () => new Error('Already held'),
  )

  const snapshot = () =>
    readdirSync(cwd, { recursive: true, withFileTypes: true })
      .map((entry) => {
        const path = join(entry.parentPath, entry.name)

        return [
          path,
          entry.isFile() ? readFileSync(path).toString('base64') : '/',
        ]
      })
      .sort()

  try {
    const before = snapshot()

    expect(candidates(cwd, ['add', 'remote/'], { preload })).toMatchObject({
      'remote/cached': 'Cached description.',
      'remote/lock-only': '',
    })

    expect(snapshot()).toEqual(before)
  } finally {
    lock.release()
  }
})
