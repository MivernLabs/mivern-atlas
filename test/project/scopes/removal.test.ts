import {
  mkdirSync,
  existsSync,
  readFileSync,
  renameSync,
  symlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import { childEnvironment } from '../../support/child-environment.ts'
import { terminalSymbols } from '../../../src/terminal/index.ts'
import { scopesSupport } from '../../support/index.ts'

const { removeFixtures, fixture, put, success, run, read } = scopesSupport

afterEach(removeFixtures)

test('adds, lists and removes project scopes with explicit output ownership', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":1,"packs":{}}\n')
  expect(success(cwd, 'scope', 'list')).toBe('No per-path scopes configured.\n')

  expect(run(cwd, 'scope', 'list', '--json')).toEqual({
    code: 0,
    stdout: '[]\n',
    stderr: '',
  })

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

  const json = run(cwd, 'scope', 'list', '--json', '--color')
  expect(json.code).toBe(0)
  expect(json.stderr).toBe('')

  expect(JSON.parse(json.stdout)).toEqual([
    {
      path: 'backend',
      packs: [{ name: 'rails', version: '1.1.0' }],
      rules: ['.atlas/scopes/backend/a.md', '.atlas/scopes/backend/z.md'],
    },
    {
      path: 'frontend',
      packs: [{ name: 'react', version: '1.0.0' }],
      rules: [],
    },
  ])

  const removed = success(cwd, 'scope', 'remove', 'frontend')

  expect(removed).toContain(
    `Deleted frontend/AGENTS.md.\n${terminalSymbols().ok} Deleted frontend/CLAUDE.md.`,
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

test('scope list --json reads stored pin versions and reports failures on stderr', () => {
  const cwd = fixture()
  const missing = run(cwd, 'scope', 'list', '--json')
  expect(missing.code).toBe(1)
  expect(missing.stdout).toBe('')
  expect(missing.stderr).toContain('Run atlas init')

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 1,
      packs: {},
      sources: { team: './catalog' },
      scopes: {
        frontend: {
          packs: {
            react: '1.0.0',
            'team/review': { version: '2.0.0', sha256: 'a'.repeat(64) },
          },
        },
      },
    }),
  )

  expect(JSON.parse(success(cwd, 'scope', 'list', '--json'))).toEqual([
    {
      path: 'frontend',
      packs: [
        { name: 'react', version: '1.0.0' },
        { name: 'team/review', version: '2.0.0' },
      ],
      rules: [],
    },
  ])

  const invalid = run(cwd, 'scope', 'remove', 'frontend', '--json')
  expect(invalid.code).toBe(2)
  expect(invalid.stdout).toBe('')
  expect(invalid.stderr).toContain('atlas scope remove does not take --json.')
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

  expect(web).toContain(
    `Deleted web/AGENTS.md.\n${terminalSymbols().ok} Deleted web/CLAUDE.md.`,
  )

  expect(existsSync(join(cwd, 'web/AGENTS.md'))).toBe(false)
  expect(existsSync(join(cwd, 'web/CLAUDE.md'))).toBe(false)

  // Without records, the bridge stays with the AGENTS.md it imports.
  const api = success(cwd, 'scope', 'remove', 'api')
  expect(api).toContain('Kept api/AGENTS.md with authored content.')

  expect(api).toContain(
    'Kept api/CLAUDE.md because Atlas kept api/AGENTS.md, which it imports.',
  )

  expect(read(cwd, 'api/CLAUDE.md')).toBe(
    '<!-- Atlas scope bridge -->\n@AGENTS.md\n',
  )

  expect(read(cwd, 'api/AGENTS.md')).toStartWith('Authored API notes.\n')
  expect(read(cwd, 'api/AGENTS.md')).not.toContain('atlas:begin')
  expect(run(cwd, 'doctor').code).toBe(0)
})

test.each([
  ['without records', true],
  ['with records', false],
])('removal keeps an AGENTS.md copied from another scope %s', (_, clone) => {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')
  mkdirSync(join(cwd, 'web'))
  mkdirSync(join(cwd, 'api'))
  success(cwd, 'add', 'react', '--path', 'web')
  success(cwd, 'add', 'rails', '--path', 'api')
  // Writing over the file keeps its identity, so its creation record matches.
  const copied = read(cwd, 'api/AGENTS.md')
  writeFileSync(join(cwd, 'web/AGENTS.md'), copied)

  if (clone) rmSync(join(cwd, '.atlas/scope-installs.json'))

  const result = run(cwd, 'scope', 'remove', 'web')
  expect(result.code).toBe(0)
  const web = result.stdout

  expect(result.stderr).toContain(
    'Kept web/AGENTS.md because its Atlas section belongs to scope api.',
  )

  expect(read(cwd, 'web/AGENTS.md')).toBe(copied)

  if (clone) {
    expect(web).toContain(
      'Kept web/CLAUDE.md because Atlas kept web/AGENTS.md, which it imports.',
    )

    expect(existsSync(join(cwd, 'web/CLAUDE.md'))).toBe(true)
  }
})

test('removal without records keeps an AGENTS.md whose section was rendered for the root', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')
  mkdirSync(join(cwd, 'web'))
  success(cwd, 'add', 'react', '--path', 'web')
  const root = read(cwd, 'AGENTS.md')
  put(cwd, 'web/AGENTS.md', root)
  rmSync(join(cwd, '.atlas/scope-installs.json'))
  const result = run(cwd, 'scope', 'remove', 'web')
  expect(result.code).toBe(0)

  expect(result.stderr).toContain(
    'Kept web/AGENTS.md because its Atlas section was not rendered for scope web.',
  )

  expect(read(cwd, 'web/AGENTS.md')).toBe(root)
  expect(existsSync(join(cwd, 'web/CLAUDE.md'))).toBe(true)
})

test('removal keeps generated output that this checkout has no creation record for', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')
  mkdirSync(join(cwd, 'web'))
  success(cwd, 'add', 'react', '--path', 'web')
  const agents = read(cwd, 'web/AGENTS.md')
  const bridge = read(cwd, 'web/CLAUDE.md')

  // Renaming a new file over each one gives it a new identity, so the records
  // no longer match, while they still show that this checkout set up the scope.
  for (const [file, text] of [
    ['web/AGENTS.md', agents],
    ['web/CLAUDE.md', bridge],
  ] as const) {
    put(cwd, `${file}.new`, text)
    renameSync(join(cwd, `${file}.new`), join(cwd, file))
  }

  const result = run(cwd, 'scope', 'remove', 'web')
  expect(result.code).toBe(0)

  expect(result.stderr).toContain(
    'web/AGENTS.md: no creation record on this machine; kept.',
  )

  // The bridge stays with the AGENTS.md it imports.
  expect(result.stdout).toContain(
    'Kept web/CLAUDE.md because Atlas kept web/AGENTS.md, which it imports.',
  )

  expect(read(cwd, 'web/AGENTS.md')).toBe(agents)
  expect(read(cwd, 'web/CLAUDE.md')).toBe(bridge)
})

// The hint quotes the folder for a POSIX shell, so pasting it runs no
// command substitution from the folder's name.
test('the missing scope hint quotes a folder name with shell syntax', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":1,"packs":{}}\n')
  const folder = 'web$(touch pwned)`touch tick`'
  const added = run(cwd, 'add', 'react', '--path', folder)

  expect(added.stderr).toContain(
    `Create it or run atlas scope remove 'web$(touch pwned)\`touch tick\`'.`,
  )

  if (process.platform === 'win32') return

  const word = /atlas scope remove (.+)\.\n/.exec(added.stderr)![1]!

  const echoed = Bun.spawnSync(['sh', '-c', `printf %s ${word}`], {
    env: childEnvironment({}),
    cwd,
  })

  expect(echoed.stdout.toString()).toBe(folder)
  expect(existsSync(join(cwd, 'pwned'))).toBe(false)
  expect(existsSync(join(cwd, 'tick'))).toBe(false)
})
