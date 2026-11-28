import {
  mkdirSync,
  existsSync,
  readFileSync,
  renameSync,
  symlinkSync,
  rmSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import { scopesSupport } from '../../support/index.ts'

const { removeFixtures, fixture, put, success, run, read } = scopesSupport

afterEach(removeFixtures)

test('adds, lists and removes project scopes with explicit output ownership', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":1,"packs":{}}\n')
  expect(success(cwd, 'scope', 'list')).toBe('No per-path scopes configured.\n')

  expect(run(cwd, 'add', 'react', '--path', 'missing').stderr).toContain(
    'Scope directory "missing" does not exist',
  )

  expect(
    run(cwd, 'add', 'react', '--path', 'frontend', '--scope', 'user').code,
  ).toBe(2)

  expect(run(cwd, 'scope', 'list', 'extra').code).toBe(2)
  mkdirSync(join(cwd, 'frontend'))
  mkdirSync(join(cwd, 'backend'))
  put(cwd, 'backend/CLAUDE.md', '@AGENTS.md\n')
  put(cwd, '.atlas/scopes/backend/z.md', 'Local rule z.\n')
  put(cwd, '.atlas/scopes/backend/a.md', 'Local rule a.\n')

  expect(success(cwd, 'add', 'react', '--path', 'frontend')).toContain(
    'Selected react@1.0.0 for frontend and synced guidance.',
  )

  success(cwd, 'add', 'rails', '--path', 'backend')

  expect(success(cwd, 'scope', 'list')).toBe(
    'frontend\n  Packs: react@1.0.0\n  Rules: none\nbackend\n  Packs: rails@1.1.0\n  Rules: .atlas/scopes/backend/a.md, .atlas/scopes/backend/z.md\n',
  )

  const removed = success(cwd, 'scope', 'remove', 'frontend')

  expect(removed).toContain(
    'Deleted frontend/AGENTS.md.\nDeleted frontend/CLAUDE.md.',
  )

  expect(existsSync(join(cwd, 'frontend/AGENTS.md'))).toBe(false)
  expect(existsSync(join(cwd, 'frontend/CLAUDE.md'))).toBe(false)

  expect(Object.keys(JSON.parse(read(cwd, 'atlas.lock.json')).scopes)).toEqual([
    'backend',
  ])

  expect(read(cwd, 'AGENTS.md')).not.toContain('frontend/AGENTS.md')

  expect(success(cwd, 'scope', 'remove', 'backend')).toContain(
    'Kept backend/CLAUDE.md with authored content.\nKept authored rules in .atlas/scopes/backend.',
  )

  expect(read(cwd, 'backend/CLAUDE.md')).toBe('@AGENTS.md\n')
  expect(read(cwd, '.atlas/scopes/backend/a.md')).toBe('Local rule a.\n')

  expect(read(cwd, 'atlas.lock.json')).toBe(
    '{\n  "schema": 1,\n  "packs": {}\n}\n',
  )

  // Atlas writes atlas.json as schema 2.
  expect(read(cwd, 'atlas.json')).toBe('{\n  "schema": 2,\n  "packs": {}\n}\n')
  expect(read(cwd, 'AGENTS.md')).not.toContain('## Scoped rules')
})

test('removal of a nested scope leaves its authored rules and the parent scope usable', () => {
  const cwd = fixture()

  put(
    cwd,
    'atlas.json',
    '{"schema":1,"packs":{},"scopes":{"apps":{"packs":{}},"apps/ui":{"packs":{}}}}\n',
  )

  put(cwd, '.atlas/scopes/apps/parent.md', 'Parent rule.\n')
  put(cwd, '.atlas/scopes/apps/ui/child.md', 'Child rule.\n')
  mkdirSync(join(cwd, 'apps/ui'), { recursive: true })
  success(cwd, 'sync')

  const authoredBridge =
    '<!-- Atlas scope bridge -->\n@AGENTS.md\n\n# Authored Claude rule\n'

  put(cwd, 'apps/ui/CLAUDE.md', authoredBridge)
  const report = success(cwd, 'scope', 'remove', 'apps/ui')

  expect(report).toContain(
    'Kept apps/ui/CLAUDE.md with authored content.\nKept authored rules in .atlas/scopes/apps/ui.',
  )

  expect(read(cwd, 'apps/ui/CLAUDE.md')).toBe(authoredBridge)
  expect(read(cwd, '.atlas/scopes/apps/ui/child.md')).toBe('Child rule.\n')
  expect(read(cwd, 'apps/AGENTS.md')).toContain('Parent rule.')
  expect(read(cwd, 'apps/AGENTS.md')).not.toContain('Child rule.')
  expect(success(cwd, 'sync')).toContain('Guidance is up to date.')
  success(cwd, 'doctor')
})

test('scope removal preserves an authored bridge, BOM-only file and original CRLF separators', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":1,"packs":{}}\n')
  const bridge = '<!-- Atlas scope bridge -->\n@AGENTS.md\n'

  for (const [folder, authored] of [
    ['bom', '\uFEFF'],
    ['empty', ''],
    ['crlf', '# Notes\r\nKeep this.\r\n'],
    ['no-final-newline', '# Notes\nKeep this.'],
    ['authored-spacing', '# Notes\n\n'],
  ] as const) {
    put(cwd, folder + '/CLAUDE.md', bridge)
    put(cwd, folder + '/AGENTS.md', authored)
    success(cwd, 'add', 'core', '--path', folder)
    success(cwd, 'scope', 'remove', folder)

    expect(readFileSync(join(cwd, folder, 'AGENTS.md'))).toEqual(
      Buffer.from(authored),
    )

    expect(read(cwd, folder + '/CLAUDE.md')).toBe(bridge)
  }
})

test('scope removal keeps a replacement bridge with the same bytes', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":1,"packs":{}}\n')
  mkdirSync(join(cwd, 'frontend'))
  success(cwd, 'add', 'core', '--path', 'frontend')
  const bridge = read(cwd, 'frontend/CLAUDE.md')
  put(cwd, 'frontend/other.md', bridge)
  renameSync(join(cwd, 'frontend/other.md'), join(cwd, 'frontend/CLAUDE.md'))
  success(cwd, 'scope', 'remove', 'frontend')
  expect(read(cwd, 'frontend/CLAUDE.md')).toBe(bridge)
})

test('removes a missing nested scope while retaining its authored rules', () => {
  const cwd = fixture()

  put(
    cwd,
    'atlas.json',
    '{"schema":1,"packs":{},"scopes":{"apps":{"packs":{}},"apps/ui":{"packs":{}}}}\n',
  )

  put(cwd, '.atlas/scopes/apps/ui/child.md', 'Child rule.\n')
  mkdirSync(join(cwd, 'apps'))
  const report = success(cwd, 'scope', 'remove', 'apps/ui')
  expect(report).toContain('Kept authored rules in .atlas/scopes/apps/ui.')
  expect(read(cwd, '.atlas/scopes/apps/ui/child.md')).toBe('Child rule.\n')
  success(cwd, 'sync')
  success(cwd, 'doctor')
})

test('scope removal rejects linked authored rules even when the project directory is missing', () => {
  const cwd = fixture()

  put(
    cwd,
    'atlas.json',
    '{"schema":1,"packs":{},"scopes":{"apps/ui":{"packs":{}}}}\n',
  )

  mkdirSync(join(cwd, '.atlas/scopes/apps/ui'), { recursive: true })
  put(cwd, 'other.md', 'Keep this.\n')

  symlinkSync(
    join(cwd, 'other.md'),
    join(cwd, '.atlas/scopes/apps/ui/child.md'),
  )

  expect(run(cwd, 'scope', 'remove', 'apps/ui').stderr).toContain(
    'Links are unsupported.',
  )

  expect(read(cwd, 'atlas.json')).toContain('apps/ui')
})

test('removal without creation records deletes generated-only output and keeps authored content', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')
  mkdirSync(join(cwd, 'web'))
  mkdirSync(join(cwd, 'api'))
  success(cwd, 'add', 'react', '--path', 'web')
  success(cwd, 'add', 'rails', '--path', 'api')

  put(
    cwd,
    'api/AGENTS.md',
    'Authored API notes.\n\n' + read(cwd, 'api/AGENTS.md'),
  )

  success(cwd, 'sync')
  // A fresh clone has no local creation records.
  rmSync(join(cwd, '.atlas/scope-installs.json'))

  const web = success(cwd, 'scope', 'remove', 'web')
  expect(web).toContain('Deleted web/AGENTS.md.\nDeleted web/CLAUDE.md.')
  expect(existsSync(join(cwd, 'web/AGENTS.md'))).toBe(false)
  expect(existsSync(join(cwd, 'web/CLAUDE.md'))).toBe(false)

  const api = success(cwd, 'scope', 'remove', 'api')
  expect(api).toContain('Kept api/AGENTS.md with authored content.')
  expect(api).toContain('Deleted api/CLAUDE.md.')
  expect(read(cwd, 'api/AGENTS.md')).toStartWith('Authored API notes.\n')
  expect(read(cwd, 'api/AGENTS.md')).not.toContain('atlas:begin')
  expect(run(cwd, 'doctor').code).toBe(0)
})
