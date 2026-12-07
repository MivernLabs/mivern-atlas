import { existsSync, readdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { takeLock } from '../../../src/files/index.ts'
import { guidanceDigest, writeCachedPack } from '../../../src/lock/index.ts'
import { githubPackLocation } from '../../../src/manifest/index.ts'
import {
  fixture,
  put,
  read,
  removeFixtures,
  run,
  success,
} from '../../support/scopes.ts'
import { rules, view } from './support.ts'

afterEach(removeFixtures)

test('reads the Codex chain with overrides and the projected scoped file', () => {
  const cwd = fixture()
  put(cwd, '.git/marker', '')

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      packs: { core: '1.1.0' },
      scopes: { 'apps/web': { packs: {} } },
    }),
  )

  put(cwd, 'AGENTS.md', 'Root instructions.\n')
  put(cwd, 'apps/AGENTS.md', 'Shadowed instructions.\n')
  put(cwd, 'apps/AGENTS.override.md', 'Read the café guide.\n')
  put(cwd, 'apps/web/placeholder', '')
  put(cwd, '.atlas/scopes/apps/web/local.md', 'Use the web checks.\n')

  const json = view(cwd, '--path', 'apps/web')
  expect(json.file.path).toBe('apps/web/AGENTS.md')

  expect(json.items.map(({ name }) => name)).toEqual([
    '.atlas/scopes/apps/web/local.md',
  ])

  const files = [
    { path: 'AGENTS.md', bytes: Buffer.byteLength('Root instructions.\n') },
    {
      path: 'apps/AGENTS.override.md',
      bytes: Buffer.byteLength('Read the café guide.\n'),
    },
    { path: 'apps/web/AGENTS.md', bytes: json.file.bytes },
  ]

  expect(json.budgets).toEqual([
    {
      host: 'codex',
      limit: 32_768,
      bytes: files.reduce((sum, file) => sum + file.bytes, 0),
      files,
    },
    {
      host: 'antigravity',
      limit: 24_000,
      bytes: json.file.bytes,
      files: files.slice(-1),
    },
  ])

  expect(rules(cwd, ['--path', 'apps/web']).stdout).toContain(
    files.map(({ path }) => path).join(' + '),
  )

  expect(existsSync(join(cwd, 'apps/web/AGENTS.md'))).toBe(false)
  expect(existsSync(join(cwd, 'atlas.lock.json'))).toBe(false)
  expect(readdirSync(join(cwd, '.atlas')).sort()).toEqual(['scopes'])
})

test('uses personal hosts and reports a file only for a guidance destination', () => {
  const cwd = fixture()
  const home = fixture()
  put(home, '.atlas/rules/personal.md', 'Personal preferences.')

  const manifest = (hosts: string[]) =>
    put(
      home,
      '.atlas/atlas.json',
      JSON.stringify({ schema: 2, packs: {}, hosts }),
    )

  const flags = ['--scope', 'user', '--home', home]

  manifest(['antigravity'])
  const targeted = view(cwd, ...flags)
  expect(targeted.file.path).toBe('~/.gemini/AGENTS.md')

  expect(targeted.budgets).toEqual([
    {
      host: 'antigravity',
      limit: 24_000,
      bytes: targeted.file.bytes,
      files: [{ path: '~/.gemini/AGENTS.md', bytes: targeted.file.bytes }],
    },
  ])

  expect(targeted.items).toMatchObject([
    { name: '~/.atlas/rules/personal.md', kind: 'rule' },
  ])

  expect(existsSync(join(home, '.gemini'))).toBe(false)

  put(home, '.atlas/rules/personal.md', 'é'.repeat(17_000))
  manifest(['codex', 'antigravity'])
  const both = view(cwd, ...flags)

  expect(both.file.path).toBe('~/.codex/AGENTS.md')
  expect(both.budgets.map(({ host }) => host)).toEqual(['antigravity'])
  expect(both.budgets[0]?.files[0]?.path).toBe('~/.gemini/AGENTS.md')

  expect(rules(cwd, flags).stderr).toContain(
    'Antigravity truncates ~/.gemini/AGENTS.md',
  )

  expect(rules(cwd, flags).stderr).not.toContain('Codex truncates')

  manifest(['codex'])
  expect(view(cwd, ...flags).budgets).toEqual([])
  expect(rules(cwd, flags).stderr).toBe('')

  manifest([])
  const untargeted = view(cwd, ...flags)
  expect(untargeted.budgets).toEqual([])
  expect(untargeted.file.path).toBeNull()
  expect(untargeted.file.bytes).toBe(untargeted.file.managedBytes)
})

test('adds no fetches for a missing or verified cached GitHub pin', () => {
  const cwd = fixture()
  const preload = join(cwd, 'fetch.ts')
  const requests = join(cwd, 'requests')
  const markdown = '## Remote\nUse the shared process.'
  const ref = 'a'.repeat(40)
  const source = { repo: 'example/handbook', ref }
  const sha256 = guidanceDigest(markdown)

  put(
    cwd,
    'fetch.ts',
    `
    import { appendFileSync } from 'node:fs'
    globalThis.fetch = async () => {
      appendFileSync(${JSON.stringify(requests)}, 'fetch\\n')
      throw new Error('Unexpected fetch.')
    }
  `,
  )

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      sources: { team: source },
      packs: { 'team/review': { version: '1.0.0', sha256 } },
    }),
  )

  const missing = rules(cwd, ['--json'], preload)
  expect(missing.code).toBe(1)
  expect(missing.stdout).toBe('')
  expect(missing.stderr).toContain('Run atlas sync online first.')
  expect(existsSync(requests)).toBe(false)
  expect(existsSync(join(cwd, '.atlas/cache'))).toBe(false)

  const pin = {
    version: '1.0.0',
    sha256,
    source: githubPackLocation(source),
    commit: ref,
  }

  const lock = JSON.stringify({ schema: 1, packs: { 'team/review': pin } })
  put(cwd, 'atlas.lock.json', lock)
  writeCachedPack(join(cwd, '.atlas/cache'), pin, markdown)

  const cached = rules(cwd, ['--json'], preload)
  expect(cached.code).toBe(0)
  expect(cached.stderr).toBe('')
  expect(JSON.parse(cached.stdout).items[0].sections[0].heading).toBe('Remote')
  expect(existsSync(requests)).toBe(false)
  expect(read(cwd, 'atlas.lock.json')).toBe(lock)
})

test('reports usage errors and unknown scopes with the appropriate exit codes', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', JSON.stringify({ schema: 2, packs: {} }))

  for (const args of [
    ['--path'],
    ['--path', '..'],
    ['--path', 'web', '--scope', 'user'],
    ['disable'],
  ]) {
    const result = rules(cwd, args)
    expect(result.code).toBe(2)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('atlas rules --help')
  }

  const missing = rules(cwd, ['--path', 'web'])
  expect(missing.code).toBe(1)
  expect(missing.stderr).toContain('Unknown scope "web".')
})

test('reads guidance while a writer holds the project lock', () => {
  const cwd = fixture()
  success(cwd, 'init')
  const path = join(cwd, '.atlas', '.write-lock')
  const lock = takeLock(path, () => new Error('Fixture lock already held.'))

  try {
    expect(view(cwd).file.path).toBe('AGENTS.md')
    expect(existsSync(path)).toBe(true)
  } finally {
    lock.release()
  }
})

test('refuses a linked Atlas state directory', () => {
  const cwd = fixture()
  const other = fixture()
  const project = join(cwd, 'project')
  put(cwd, 'project/atlas.json', JSON.stringify({ schema: 2, packs: {} }))
  put(other, 'rules/private.md', 'External instructions.')
  symlinkSync(other, join(project, '.atlas'), 'junction')

  const result = rules(project, ['--json'])
  expect(result.code).toBe(1)
  expect(result.stdout).toBe('')
  expect(result.stderr).toContain('must be a real directory (found a symlink)')
})

test('requires project initialization even when the manifest exists', () => {
  const root = fixture()
  const cwd = join(root, 'project')
  put(root, 'project/atlas.json', JSON.stringify({ schema: 2, packs: {} }))

  const result = rules(cwd, ['--json'])
  const sync = run(cwd, 'sync', '--no-color')

  expect(result.code).toBe(1)
  expect(result.stdout).toBe('')
  expect(result.stderr).toBe(sync.stderr)
  expect(result.stderr).toContain('Run atlas init in the project root.')
  expect(existsSync(join(cwd, '.atlas'))).toBe(false)
})

test('reports an edited managed section with the same recovery steps as sync', () => {
  const cwd = fixture()
  success(cwd, 'init')

  const edited = read(cwd, 'AGENTS.md').replace(
    '<!-- atlas:end -->',
    'Direct edit.\n<!-- atlas:end -->',
  )

  put(cwd, 'AGENTS.md', edited)

  const result = rules(cwd, ['--json'])
  const sync = run(cwd, 'sync', '--no-color')

  expect(result.code).toBe(1)
  expect(result.stdout).toBe('')
  expect(result.stderr).toBe(sync.stderr)
  expect(result.stderr).toContain('The Atlas section in AGENTS.md was edited.')
  expect(read(cwd, 'AGENTS.md')).toBe(edited)
})
