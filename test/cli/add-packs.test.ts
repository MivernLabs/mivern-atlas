import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { githubFixtureEnvironment } from '../support/child-environment.ts'
import {
  childEnvironment,
  cliSupport,
  shellArgument,
} from '../support/index.ts'

const { cli, fixture, run, removeFixtures } = cliSupport

afterEach(removeFixtures)

test('selects multiple packs in one scope and reports the selection once', () => {
  const cwd = fixture()

  expect(run(cwd, 'init').code).toBe(0)
  mkdirSync(join(cwd, 'web'))

  const result = run(cwd, 'add', 'react', 'typescript@1.0.0', '--path', 'web')
  expect(result.code).toBe(0)

  expect(result.stdout).toContain(
    'Selected 2 packs and synced guidance.\n  web/react@1.0.0\n  web/typescript@1.0.0\n',
  )

  expect(result.stdout.match(/and synced guidance/g)).toHaveLength(1)

  for (const file of ['atlas.json', 'atlas.lock.json']) {
    const raw = JSON.parse(readFileSync(join(cwd, file), 'utf8'))
    expect(Object.keys(raw.packs)).toEqual(['core'])
    expect(Object.keys(raw.scopes.web.packs)).toEqual(['react', 'typescript'])
  }

  const guidance = readFileSync(join(cwd, 'web', 'AGENTS.md'), 'utf8')
  expect(guidance).toContain('react@1.0.0')
  expect(guidance).toContain('typescript@1.0.0')
})

test.each([
  ['reactt', 'Did you mean react?'],
  ['react@1.0.0', 'Pack "react" appears more than once.'],
  ['core', 'Pack "core" is already selected.'],
])(
  'leaves the project unchanged when validation fails for %s',
  (bad, message) => {
    const cwd = fixture()
    expect(run(cwd, 'init').code).toBe(0)
    const files = ['atlas.json', 'atlas.lock.json', 'AGENTS.md']

    const snapshot = () => [
      ...files.map((file) => readFileSync(join(cwd, file), 'utf8')),
      ...readdirSync(join(cwd, '.atlas')),
    ]

    const before = snapshot()

    const result = run(cwd, 'add', 'react', bad)
    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain(message)
    expect(snapshot()).toEqual(before)
  },
)

test('names the manifest when a batch includes a personal pin', () => {
  const cwd = fixture()
  const home = fixture()
  const profile = ['--scope', 'user', '--home', home]
  expect(run(cwd, 'init', ...profile).code).toBe(0)
  expect(run(cwd, 'add', 'core', ...profile).code).toBe(0)
  const result = run(cwd, 'add', 'react', 'core', ...profile)
  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    '~/.atlas/atlas.json already pins core@1.2.0.',
  )
})

test.each([
  ['team/custom', './packs/custom/1.0.0.json'],
  ['./packs/custom/1.0.0.json', 'team/custom'],
])('selects %s and %s without a generated duplicate', (first, second) => {
  const cwd = fixture()
  const folder = join(cwd, 'packs', 'custom')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'rules.md'), '# Custom rules')

  writeFileSync(
    join(folder, '1.0.0.json'),
    JSON.stringify({
      schema: 1,
      name: 'custom',
      version: '1.0.0',
      resources: [{ kind: 'instructions', path: 'rules.md' }],
    }),
  )

  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'source', 'add', 'team', './packs').code).toBe(0)

  const result = run(cwd, 'add', first, second)
  expect(result.code).toBe(0)

  expect(result.stderr).not.toContain('selected from both')

  const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))

  expect(Object.keys(manifest.packs).sort()).toEqual([
    'core',
    expect.stringMatching(/^local-[a-f0-9]+\/custom$/),
    'team/custom',
  ])
})

test('named sources follow the single add warning rule in a batch', () => {
  const cwd = fixture()
  const folder = join(cwd, 'packs', 'custom')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, '1.0.0.md'), '# Custom rules')

  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'source', 'add', 'team', './packs').code).toBe(0)
  expect(run(cwd, 'source', 'add', 'other', './packs').code).toBe(0)
  expect(run(cwd, 'add', 'team/custom').code).toBe(0)

  const result = run(cwd, 'add', 'other/custom', 'react')
  expect(result.code).toBe(0)
  expect(result.stderr).not.toContain('selected from both')
})

test('warns when a batch selects a generated twin and a direct descriptor', () => {
  const cwd = fixture()
  const folder = join(cwd, 'packs', 'custom')
  const alias = 'local-000000000000'
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'rules.md'), '# Custom rules')

  writeFileSync(
    join(folder, '1.0.0.json'),
    JSON.stringify({
      schema: 1,
      name: 'custom',
      version: '1.0.0',
      resources: [{ kind: 'instructions', path: 'rules.md' }],
    }),
  )

  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'source', 'add', alias, 'packs').code).toBe(0)
  const result = run(cwd, 'add', `${alias}/custom`, './packs/custom/1.0.0.json')
  expect(result.code).toBe(0)
  expect(result.stderr).toContain(`selected from both ${alias} and local-`)
  expect(result.stderr).toContain(`Run atlas remove ${alias}/custom`)
})

test('preserves a re-add when local rules already render the edited section', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const guidance = join(cwd, 'AGENTS.md')
  const original = readFileSync(guidance, 'utf8').split('\n')[0]!
  writeFileSync(join(cwd, '.atlas', 'rules', 'extra.md'), 'Edited.\n')

  expect(run(cwd, 'sync').code).toBe(0)
  const rendered = readFileSync(guidance, 'utf8')
  writeFileSync(guidance, original + rendered.slice(rendered.indexOf('\n')))

  expect(run(cwd, 'add', 'core').code).toBe(0)
  expect(readFileSync(guidance, 'utf8')).toBe(rendered)
})

test('checks every request before fetching and writes nothing if a later fetch fails', () => {
  const cwd = fixture()
  const mock = fixture()
  const preload = join(mock, 'github.ts')
  const requests = join(mock, 'requests.log')
  const ref = 'a'.repeat(40)

  writeFileSync(
    preload,
    `
    import { appendFileSync } from 'node:fs'
    import { createHash } from 'node:crypto'
    globalThis.fetch = async (input) => {
      const url = new URL(input)
      appendFileSync(${JSON.stringify(requests)}, url.pathname + '\\n')
      if (url.searchParams.get('ref') !== '${ref}') throw new Error('Unexpected ref')
      const path = url.pathname.split('/contents/')[1]
      if (!path?.startsWith('good/')) return new Response(null, { status: 503 })
      const text = path.endsWith('.json')
        ? JSON.stringify({ schema: 1, name: 'good', version: '1.0.0', resources: [{ kind: 'instructions', path: 'rules.md' }] })
        : '# GitHub rules'
      const bytes = Buffer.from(text)
      const sha = createHash('sha1').update('blob ' + bytes.length + '\\0').update(bytes).digest('hex')
      return Response.json({ type: 'file', path, size: bytes.length, encoding: 'base64', content: bytes.toString('base64'), sha })
    }
  `,
  )

  expect(run(cwd, 'init').code).toBe(0)
  const manifest = join(cwd, 'atlas.json')
  const initial = JSON.parse(readFileSync(manifest, 'utf8'))
  const local = join(cwd, 'catalog', 'notes')
  mkdirSync(local, { recursive: true })
  writeFileSync(join(local, '1.0.0.md'), '# Local notes')

  initial.sources = {
    team: { repo: 'example/handbook', ref },
    loc: './catalog',
  }

  writeFileSync(manifest, JSON.stringify(initial))
  const before = snapshot(cwd)

  function add(...packs: string[]) {
    return Bun.spawnSync(
      [process.execPath, '--preload', preload, cli, 'add', ...packs],
      {
        cwd,
        env: githubFixtureEnvironment(fixture()),
      },
    )
  }

  for (const [pack, message] of [
    ['core', 'already selected'],
    ['team/good@1.0.0', 'appears more than once'],
    ['not a pack', 'Invalid pack request'],
    ['reactt', 'Unknown pack "reactt"'],
    ['react@99.99.99', 'Pack react@99.99.99 is unavailable'],
    ['nope/thing', 'Unknown pack source "nope"'],
    ['loc/missing', 'Cannot find a directory for local pack "loc/missing"'],
    ['loc/notes@99.99.99', 'Local pack loc/notes@99.99.99 must resolve'],
  ] as const) {
    const invalid = add('team/good@1.0.0', pack)
    expect(invalid.exitCode).toBe(1)
    expect(invalid.stderr.toString()).toContain(message)
    expect(existsSync(requests)).toBe(false)
    expect(snapshot(cwd)).toEqual(before)
  }

  const guidance = join(cwd, 'AGENTS.md')
  const original = readFileSync(guidance, 'utf8')

  writeFileSync(
    guidance,
    original.replace('<!-- atlas:end -->', 'Edited.\n<!-- atlas:end -->'),
  )

  const edited = snapshot(cwd)

  const blocked = add('team/good@1.0.0')
  expect(blocked.exitCode).toBe(1)

  expect(blocked.stderr.toString()).toContain(
    'The Atlas section in AGENTS.md was edited.',
  )

  expect(existsSync(requests)).toBe(false)
  expect(snapshot(cwd)).toEqual(edited)
  writeFileSync(guidance, original)

  const failed = add('team/good@1.0.0', 'team/bad@1.0.0')
  expect(failed.exitCode).toBe(1)
  expect(failed.stdout.toString()).toBe('')
  expect(failed.stderr.toString()).toContain('503')

  expect(
    readFileSync(requests, 'utf8')
      .trim()
      .split('\n')
      .map((path) => path.split('/contents/')[1]),
  ).toEqual(['good/1.0.0.json', 'good/rules.md', 'bad/1.0.0.json'])

  expect(snapshot(cwd)).toEqual(before)
  expect(existsSync(join(cwd, '.atlas', 'cache'))).toBe(false)

  mkdirSync(join(cwd, 'web'))
  const scopedRules = join(cwd, '.atlas', 'scopes', 'web')
  mkdirSync(scopedRules, { recursive: true })
  const scopedRule = join(scopedRules, 'extra.md')
  writeFileSync(scopedRule, 'Before.\n')
  expect(run(cwd, 'add', 'react', '--path', 'web').code).toBe(0)
  const scopedGuidance = join(cwd, 'web', 'AGENTS.md')

  const editedScope = readFileSync(scopedGuidance, 'utf8').replace(
    'Before.',
    'After.',
  )

  writeFileSync(scopedGuidance, editedScope)
  writeFileSync(scopedRule, 'After.\n')

  // A root add can clear the checksum in an unchanged scope without fetching
  // any pack to decide whether that scope's body already matches its rules.
  const repaired = add('team/good@1.0.0')
  expect(repaired.exitCode).toBe(0)
  expect(readFileSync(scopedGuidance, 'utf8')).not.toBe(editedScope)
  expect(readFileSync(scopedGuidance, 'utf8')).toContain('After.')
  expect(run(cwd, 'remove', 'team/good').code).toBe(0)
  expect(add('team/good@1.0.0', '--path', 'web').exitCode).toBe(0)

  // A local add can still fetch a pinned scoped pack when its cache is cold.
  // The preflight must also run before that request.
  rmSync(join(cwd, '.atlas', 'cache'), { recursive: true })
  writeFileSync(requests, '')
  const current = readFileSync(guidance, 'utf8')

  writeFileSync(
    guidance,
    current.replace('<!-- atlas:end -->', 'Pending edit.\n<!-- atlas:end -->'),
  )

  const blockedScope = add('typescript')
  expect(blockedScope.exitCode).toBe(1)

  expect(blockedScope.stderr.toString()).toContain(
    'The Atlas section in AGENTS.md was edited.',
  )

  expect(readFileSync(requests, 'utf8')).toBe('')
})

test('checks the reserved Cline file before fetching a personal pack', () => {
  const cwd = fixture()
  const home = fixture()
  const profile = ['--scope', 'user', '--home', home]
  const cline = join(home, '.cline', 'rules', 'atlas.md')
  const preload = join(cwd, 'github.ts')
  const requests = join(cwd, 'requests.log')

  mkdirSync(join(home, '.cline'))
  expect(run(cwd, 'init', ...profile).code).toBe(0)

  const manifest = join(home, '.atlas', 'atlas.json')
  const initial = JSON.parse(readFileSync(manifest, 'utf8'))

  writeFileSync(
    manifest,
    JSON.stringify({
      ...initial,
      hosts: ['cline'],
      sources: { team: { repo: 'example/handbook', ref: 'a'.repeat(40) } },
    }),
  )

  writeFileSync(cline, '# Local instructions\n\n' + readFileSync(cline, 'utf8'))

  writeFileSync(
    preload,
    `
    import { writeFileSync } from 'node:fs'
    globalThis.fetch = async (input) => {
      writeFileSync(${JSON.stringify(requests)}, String(input))
      return new Response(null, { status: 503 })
    }
  `,
  )

  const before = snapshot(home)

  const result = Bun.spawnSync(
    [
      process.execPath,
      '--preload',
      preload,
      cli,
      'add',
      'team/good@1.0.0',
      ...profile,
    ],
    {
      cwd,
      env: githubFixtureEnvironment(home, {
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0',
        GH_TOKEN: '',
        GITHUB_TOKEN: '',
      }),
    },
  )

  expect(result.exitCode).toBe(1)
  expect(existsSync(requests)).toBe(false)

  expect(result.stderr.toString()).toContain(
    `~/.cline/rules/atlas.md is reserved for Atlas guidance. Move local instructions to a separate rule file, then run atlas sync --scope user --home ${shellArgument(home)}.`,
  )

  expect(snapshot(home)).toEqual(before)
})

function snapshot(directory: string): unknown {
  return readdirSync(directory, { withFileTypes: true }).map((entry) => {
    const path = join(directory, entry.name)

    return [
      entry.name,
      entry.isDirectory() ? snapshot(path) : readFileSync(path),
    ]
  })
}

test('unknown pack sources print the scope of the profile to register them in', () => {
  const cwd = fixture()
  const home = join(fixture(), 'profile home')
  mkdirSync(home)

  const invoke = (...args: string[]) => {
    const result = Bun.spawnSync([process.execPath, cli, ...args], {
      cwd,
      env: childEnvironment({ HOME: home, USERPROFILE: home }),
    })

    return { code: result.exitCode, stderr: result.stderr.toString() }
  }

  expect(invoke('init', '--scope', 'user').code).toBe(0)

  for (const [options, flags] of [
    [[], '--scope user'],
    [['--home', home], `--scope user --home ${shellArgument(home)}`],
  ] as const) {
    const result = invoke('add', 'team/review', '--scope', 'user', ...options)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('Unknown pack source "team".')

    expect(result.stderr).toContain(
      `Run atlas source add team <path-or-repo> ${flags} to register it.`,
    )
  }
})
