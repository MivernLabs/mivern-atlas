import {
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { githubFixtureEnvironment } from '../../support/child-environment.ts'
import { hosts } from '../../../src/hosts/index.ts'
import { takeLock } from '../../../src/files/index.ts'
import { cliSupport } from '../../support/index.ts'

import { completionProject } from './project.ts'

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
      '__complete',
      '--',
      ...args,
    ],
    {
      cwd,
      env: githubFixtureEnvironment(home ?? cwd, {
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

test('completes bundled, local and GitHub names, source prefixes and exact versions', () => {
  const cwd = completionProject()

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
  const cwd = completionProject()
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
  const cwd = completionProject()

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

test('matches scope paths containing equals and normalizes backslash prefixes', () => {
  const cwd = fixture()

  writeFileSync(
    join(cwd, 'atlas.json'),
    JSON.stringify({
      schema: 2,
      packs: {},
      scopes: {
        'apps/build=fast': { packs: {} },
        'apps/mobile client': { packs: {} },
      },
    }),
  )

  expect(candidates(cwd, ['scope', 'remove', 'apps/build=f'])).toEqual({
    'apps/build=fast': 'Project scope',
  })

  expect(candidates(cwd, ['rules', '--path=apps/build=f'])).toEqual({
    'apps/build=fast': 'Project scope',
  })

  expect(candidates(cwd, ['rules', '--path', 'apps\\mob'])).toEqual({
    'apps/mobile client': 'Project scope',
  })
})

test('completes only pack versions with known skill resources', () => {
  const cwd = completionProject()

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

test('completes project-sourced skills for a personal install from the project', () => {
  const cwd = completionProject()
  const home = fixture()

  expect(
    candidates(cwd, ['skill', 'add', '--scope=user', 'team/'], { home }),
  ).toEqual({
    'team/review': 'Local review description.',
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

  const configured = completionProject()

  writeFileSync(join(configured, 'atlas.lock.json'), '{bad')
  expect(run(configured, ['add', 'remote/'])).toEqual(empty)
})

test('skips malformed local descriptors and completes other packs and versions', () => {
  const cwd = completionProject()

  writeFileSync(join(cwd, 'catalog', 'review', '2.0.0.json'), '{bad')

  expect(candidates(cwd, ['add', 'team/'])).toEqual({
    'team/': 'Catalog source',
    'team/plain': 'Local plain description.',
  })

  expect(candidates(cwd, ['add', 'team/review@'])).toEqual({
    'team/review@1.0.0': 'Legacy',
  })
})

test('skips Latin-1 local Markdown and descriptors in completion', () => {
  const cwd = completionProject()

  writeFileSync(
    join(cwd, 'catalog/review/1.0.0.md'),
    Buffer.from('# Café\n', 'latin1'),
  )

  const descriptor = join(cwd, 'catalog/review/2.0.0.json')
  const raw = readFileSync(descriptor, 'utf8')
  const data = { ...JSON.parse(raw), description: 'Café' }
  writeFileSync(descriptor, Buffer.from(JSON.stringify(data), 'latin1'))

  expect(candidates(cwd, ['add', 'team/'])).toEqual({
    'team/': 'Catalog source',
    'team/plain': 'Local plain description.',
  })

  expect(candidates(cwd, ['add', 'team/review@'])).toEqual({})
})

test('makes zero fetches and completes while a write lock is held without changing any files', () => {
  const cwd = completionProject()
  const preload = join(cwd, 'fetch-preload.ts')

  writeFileSync(
    preload,
    [
      'let fetches = 0',
      'globalThis.fetch = () => { fetches++; throw new Error("Unexpected fetch") }',
      'process.on("exit", () => { if (fetches !== 0) process.exitCode = 99 })',
    ].join('\n'),
  )

  const catalog = join(cwd, 'catalog')
  const broken = join(catalog, 'broken')
  mkdirSync(broken)
  symlinkSync(join(catalog, 'review'), join(broken, '1.0.0.json'), 'junction')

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

    expect(candidates(cwd, ['add', 'team/'], { preload })).toEqual({
      'team/': 'Catalog source',
      'team/plain': 'Local plain description.',
      'team/review': 'Local review description.',
    })

    expect(snapshot()).toEqual(before)
  } finally {
    lock.release()
  }
})
