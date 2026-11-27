import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { parseLockfile, serializeLockfile } from '../src/lock/index.ts'
import { parseManifest } from '../src/manifest/index.ts'
import { createProject, syncProject } from '../src/project/index.ts'

const cli = join(import.meta.dir, '..', 'src', 'cli.ts')
const fixtures: string[] = []

function fixture() {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-scopes-')))
  fixtures.push(cwd)
  mkdirSync(join(cwd, '.atlas'))
  writeFileSync(join(cwd, 'CLAUDE.md'), '@AGENTS.md\n')
  return cwd
}

function put(cwd: string, file: string, contents: string | Buffer) {
  const path = join(cwd, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
}

function read(cwd: string, file: string) {
  return readFileSync(join(cwd, file), 'utf8')
}

function run(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], {
    cwd,
    env: { ...process.env, PATH: '', CODEX_HOME: '', COPILOT_HOME: '' },
  })
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  }
}

function success(cwd: string, ...args: string[]) {
  const result = run(cwd, ...args)
  if (result.code !== 0) throw new Error(result.stderr || result.stdout)
  return result.stdout
}

afterEach(() => {
  for (const cwd of fixtures.splice(0))
    rmSync(cwd, { recursive: true, force: true })
})

test('reads project scope pins in the same forms as root pins', () => {
  const raw =
    '{"schema":1,"packs":{"core":"1.0.0"},"sources":{"team":"./catalog"},"scopes":{"apps/control plane":{"packs":{"rails":"1.0.0","team/check":{"version":"2.0.0","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}}}}'
  expect(parseManifest(raw, 'atlas.json')).toEqual({
    schema: 1,
    sources: { team: './catalog' },
    packs: { core: '1.0.0' },
    scopes: {
      'apps/control plane': {
        packs: {
          rails: '1.0.0',
          'team/check': {
            version: '2.0.0',
            sha256:
              'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          },
        },
      },
    },
  })
  expect(() => parseManifest(raw, '~/.atlas/atlas.json', 'user')).toThrow(
    'only supported in project manifests',
  )
})

test.each([
  '',
  '.',
  './frontend',
  'frontend/.',
  'frontend/..',
  '../frontend',
  'pkg/../frontend',
  '/frontend',
  'frontend/',
  'pkg//frontend',
  'pkg\\frontend',
  'C:/frontend',
  'C:frontend',
  'a\u0000b',
  'a\nb',
  '.atlas/scopes',
  '.agents/skills',
  'pkg/.claude',
  '.git/hooks',
  'pkg/node_modules/ui',
  'pkg/.GIT',
])('rejects scope path %j', (path) => {
  const raw = JSON.stringify({
    schema: 1,
    packs: {},
    scopes: { [path]: { packs: {} } },
  })
  expect(() => parseManifest(raw, 'atlas.json')).toThrow('Invalid scope path')
  expect(() => parseLockfile(raw)).toThrow('Invalid scope path')
})

test('rejects malformed scope groups and pins', () => {
  const parse = (scopes: unknown) =>
    parseManifest(
      JSON.stringify({ schema: 1, packs: {}, scopes }),
      'atlas.json',
    )
  expect(() => parse([])).toThrow('Expected a scopes object')
  expect(() => parse({ frontend: { packs: {}, sources: {} } })).toThrow(
    'contain only a packs object',
  )
  expect(() => parse({ frontend: {} })).toThrow('contain only a packs object')
  expect(() => parse({ frontend: { packs: { react: 'latest' } } })).toThrow(
    'Invalid pack pin in atlas.json scopes["frontend"]: react.',
  )
  expect(() =>
    parse({ frontend: { packs: { 'team/react': '1.0.0' } } }),
  ).toThrow('Invalid pack pin')
})

test('keeps unscoped lock bytes and records independent scope versions', () => {
  const old = `{
  "schema": 1,
  "packs": {
    "core": {
      "version": "1.0.0",
      "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "source": "atlas"
    }
  }
}
`
  const unscoped = parseLockfile(old)
  expect(serializeLockfile(unscoped)).toBe(old)
  expect(serializeLockfile({ ...unscoped, scopes: {} })).toBe(old)

  const canonical = `{
  "schema": 1,
  "packs": {},
  "scopes": {
    "a/frontend": {
      "packs": {
        "team/check": {
          "version": "1.0.0",
          "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "source": "path:./catalog"
        }
      }
    },
    "server": {
      "packs": {
        "team/check": {
          "version": "2.0.0",
          "sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          "source": "github:example/catalog:packs",
          "commit": "0123456789abcdef0123456789abcdef01234567"
        }
      }
    }
  }
}
`
  const parsed = parseLockfile(canonical)
  expect(parsed.scopes?.['server']?.packs['team/check']?.version).toBe('2.0.0')
  expect(parsed.scopes?.['a/frontend']?.packs['team/check']?.version).toBe(
    '1.0.0',
  )
  const reordered = {
    ...parsed,
    scopes: {
      server: parsed.scopes!.server!,
      'a/frontend': parsed.scopes!['a/frontend']!,
    },
  }
  expect(serializeLockfile(reordered)).toBe(canonical)
  expect(() =>
    parseLockfile(
      '{"schema":1,"packs":{},"scopes":{"server":{"packs":{}},"server":{"packs":{}}}}',
    ),
  ).toThrow('duplicate key "server"')
})

test('creates, appends and replaces a scoped section while preserving BOM, line endings and authored bytes', () => {
  const cwd = fixture()
  mkdirSync(join(cwd, 'frontend'))
  put(
    cwd,
    'atlas.json',
    '{"schema":1,"packs":{},"scopes":{"frontend":{"packs":{}}}}\n',
  )
  const preamble = `Generated by Atlas for \x60frontend\x60 from .atlas/scopes/frontend and the packs pinned in atlas.json. Edit those, then run atlas sync.
Rules from .atlas/scopes for this folder take precedence over any pack rule they contradict.
Order: scope rules, then pack rules.`
  // These SHA-256 values were calculated from the literal LF bodies independently of Atlas.
  const generated = `<!-- atlas:begin sha256=2e504014350f4dfa9162ab308787176e09617238274f95740e84a343b1a01b33 -->
${preamble}
<!-- atlas:end -->
`
  success(cwd, 'sync')
  expect(read(cwd, 'frontend/AGENTS.md')).toBe(generated)
  expect(read(cwd, 'frontend/CLAUDE.md')).toBe(
    '<!-- Atlas scope bridge -->\n@AGENTS.md\n',
  )

  const prefix = Buffer.from([
    0xef, 0xbb, 0xbf, 0x23, 0x20, 0xff, 0x0d, 0x0a, 0x0d, 0x0a,
  ])
  const suffix = Buffer.from('\r\n\r\n# Keep café\r\n')
  const file = 'frontend/AGENTS.md'
  put(cwd, file, prefix)
  success(cwd, 'sync')
  expect(readFileSync(join(cwd, file))).toEqual(
    Buffer.concat([prefix, Buffer.from(generated.replaceAll('\n', '\r\n'))]),
  )
  put(
    cwd,
    file,
    Buffer.concat([
      prefix,
      Buffer.from(generated.trimEnd().replaceAll('\n', '\r\n')),
      suffix,
    ]),
  )
  put(cwd, '.atlas/scopes/frontend/local.md', 'Front-end test rule.\n')
  success(cwd, 'sync')
  const replacement = `<!-- atlas:begin sha256=44aef7a6f70ad82d1dde6b3dfa81e2500cdd9248159c9b48db7acc80f58be0da -->
${preamble}

<!-- rules: .atlas/scopes/frontend/local.md -->

Front-end test rule.
<!-- atlas:end -->`
  expect(readFileSync(join(cwd, file))).toEqual(
    Buffer.concat([
      prefix,
      Buffer.from(replacement.replaceAll('\n', '\r\n')),
      suffix,
    ]),
  )
  const removed = success(cwd, 'scope', 'remove', 'frontend')
  expect(removed).toContain('Kept frontend/AGENTS.md with authored content.')
  expect(readFileSync(join(cwd, file))).toEqual(
    Buffer.concat([prefix, suffix.subarray(2)]),
  )
})

test('syncs and checks a monorepo with a shared root and separate Rails and React scopes', () => {
  const cwd = fixture()
  put(
    cwd,
    'atlas.json',
    '{"schema":1,"packs":{"core":"1.0.0"},"scopes":{"control-plane":{"packs":{"rails":"1.0.0"}},"apps/web":{"packs":{"react":"1.0.0"}}}}\n',
  )
  put(
    cwd,
    '.atlas/rules/shared.md',
    '# Shared rules\n\nShared build commands.\n',
  )
  put(
    cwd,
    '.atlas/scopes/control-plane/z.md',
    'Apply the last control-plane rule.\n',
  )
  put(
    cwd,
    '.atlas/scopes/control-plane/a.md',
    'Apply the first control-plane rule.\n',
  )
  put(cwd, '.atlas/scopes/apps/web/review.md', 'Run the web review.\n')
  put(cwd, 'control-plane/app.rb', "puts 'control plane'\n")
  put(cwd, 'apps/web/index.tsx', 'export const App = () => null;\n')
  put(cwd, 'apps/web/.claude/CLAUDE.md', '# Web guide\n\n@../AGENTS.md\n')

  expect(success(cwd, 'sync', '--dry-run')).toContain(
    'Would create control-plane/CLAUDE.md.',
  )
  expect(existsSync(join(cwd, 'control-plane/AGENTS.md'))).toBe(false)
  success(cwd, 'sync', '--offline')
  const root = read(cwd, 'AGENTS.md')
  expect(root).toContain(`## Scoped rules

- Before editing files under \`control-plane/\`, read \`control-plane/AGENTS.md\`.
- Before editing files under \`apps/web/\`, read \`apps/web/AGENTS.md\`.

<!-- rules: .atlas/rules/shared.md -->

# Shared rules

Shared build commands.

<!-- pack: core@1.0.0 -->`)
  expect(root).not.toContain('<!-- pack: rails@')
  expect(root).not.toContain('<!-- pack: react@')
  expect(read(cwd, 'control-plane/AGENTS.md'))
    .toContain(`<!-- rules: .atlas/scopes/control-plane/a.md -->

Apply the first control-plane rule.

<!-- rules: .atlas/scopes/control-plane/z.md -->

Apply the last control-plane rule.

<!-- pack: rails@1.0.0 -->`)
  const web = read(cwd, 'apps/web/AGENTS.md')
  expect(web).toContain('Run the web review.\n\n<!-- pack: react@1.0.0 -->')
  expect(web).not.toContain('<!-- pack: core@')
  expect(existsSync(join(cwd, 'apps/web/CLAUDE.md'))).toBe(false)
  expect(read(cwd, 'apps/web/.claude/CLAUDE.md')).toBe(
    '# Web guide\n\n@../AGENTS.md\n',
  )
  const diagnosis = success(cwd, 'doctor')
  expect(diagnosis).toContain(
    'OK control-plane/AGENTS.md: Generated guidance matches the rules and pins.',
  )
  expect(diagnosis).toContain(
    'OK control-plane/CLAUDE.md: Imports control-plane/AGENTS.md.',
  )
  expect(diagnosis).toContain(
    'OK apps/web/.claude/CLAUDE.md: Imports apps/web/AGENTS.md.',
  )
  expect(diagnosis).not.toContain('WARN')
  expect(success(cwd, 'sync')).toContain('Guidance is up to date.')

  put(cwd, 'control-plane/CLAUDE.md', 'Use `@AGENTS.md` as a code example.\n')
  expect(run(cwd, 'doctor').stdout).toContain(
    'FAIL control-plane/CLAUDE.md: Add @AGENTS.md',
  )
  success(cwd, 'sync')
  expect(read(cwd, 'control-plane/CLAUDE.md')).toBe(
    'Use `@AGENTS.md` as a code example.\n',
  )
})

test('rejects subdirectories in flat rules and links in scoped rules or guidance paths', () => {
  const cwd = fixture()
  const outside = fixture()
  const rules = join(cwd, '.atlas/scopes/frontend')
  mkdirSync(rules, { recursive: true })
  mkdirSync(join(cwd, 'frontend'))
  put(
    cwd,
    'atlas.json',
    '{"schema":1,"packs":{},"scopes":{"frontend":{"packs":{}}}}\n',
  )
  mkdirSync(join(cwd, '.atlas/rules/unexpected'), { recursive: true })
  expect(run(cwd, 'sync').stderr).toContain(
    'Rule directories are flat. Use .atlas/scopes/<path>/',
  )
  rmSync(join(cwd, '.atlas/rules/unexpected'), { recursive: true })
  mkdirSync(join(rules, 'unexpected'))
  expect(run(cwd, 'sync').stderr).toContain('Rule directories are flat.')
  rmSync(join(rules, 'unexpected'), { recursive: true })

  put(outside, 'linked.md', 'Do not follow.\n')
  const link = join(rules, 'linked.md')
  symlinkSync(join(outside, 'linked.md'), link)
  expect(run(cwd, 'sync').stderr).toContain('Links are unsupported.')
  rmSync(link)
  linkSync(join(outside, 'linked.md'), link)
  expect(run(cwd, 'sync').stderr).toContain('Hard links are unsupported.')
  rmSync(rules, { recursive: true })
  symlinkSync(outside, rules, 'dir')
  expect(run(cwd, 'sync').stderr).toContain('uses symlink')
  rmSync(rules)

  rmSync(join(cwd, 'frontend'), { recursive: true })
  symlinkSync(outside, join(cwd, 'frontend'), 'dir')
  expect(run(cwd, 'sync').stderr).toContain('uses symlink')
  expect(existsSync(join(outside, 'AGENTS.md'))).toBe(false)
  expect(existsSync(join(cwd, 'AGENTS.md'))).toBe(false)
})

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

test('resolves and updates scoped source packs independently', () => {
  const cwd = fixture()
  put(
    cwd,
    'atlas.json',
    '{"schema":1,"packs":{},"sources":{"team":"./catalog"}}\n',
  )
  put(cwd, 'catalog/review/1.0.0.md', '# Review v1\n')
  put(cwd, 'catalog/review/2.0.0.md', '# Review v2\n')
  mkdirSync(join(cwd, 'one'))
  mkdirSync(join(cwd, 'two'))
  success(cwd, 'add', 'team/review@1.0.0', '--path', 'one')
  success(cwd, 'add', 'team/review', '--path', 'two')
  success(cwd, 'add', 'team/review', '--path', 'one')
  expect(read(cwd, 'one/AGENTS.md')).toContain(
    '<!-- pack: team/review@1.0.0 -->\n\n# Review v1',
  )
  expect(read(cwd, 'two/AGENTS.md')).toContain(
    '<!-- pack: team/review@2.0.0 -->\n\n# Review v2',
  )
  const before = JSON.parse(read(cwd, 'atlas.lock.json'))
  expect(before.scopes.one.packs['team/review'].version).toBe('1.0.0')
  expect(before.scopes.two.packs['team/review'].version).toBe('2.0.0')
  expect(success(cwd, 'doctor')).not.toContain('WARN')
  expect(success(cwd, 'update')).toBe(
    'Updated pack pins:\none: team/review: 1.0.0 → 2.0.0\n',
  )
  expect(read(cwd, 'one/AGENTS.md')).toContain(
    '<!-- pack: team/review@2.0.0 -->\n\n# Review v2',
  )
  expect(
    JSON.parse(read(cwd, 'atlas.lock.json')).scopes.one.packs['team/review']
      .version,
  ).toBe('2.0.0')
  success(cwd, 'sync', '--offline')
  success(cwd, 'doctor')
})

test('doctor warns about file and chain sizes and overlapping packs and fails for a missing scope', () => {
  const cwd = fixture()
  put(
    cwd,
    'atlas.json',
    '{"schema":1,"packs":{"react":"1.0.0"},"scopes":{"apps":{"packs":{"react":"1.0.0"}},"apps/ui":{"packs":{"react":"1.0.0"}}}}\n',
  )
  put(cwd, 'AGENTS.md', 'b'.repeat(16000) + '\n')
  put(cwd, 'apps/AGENTS.md', 'a'.repeat(16000) + '\n')
  mkdirSync(join(cwd, 'apps/ui'))
  success(cwd, 'sync')
  const report = success(cwd, 'doctor')
  expect(report).toContain(
    'WARN apps/AGENTS.md: Codex guidance chain (AGENTS.md + apps/AGENTS.md)',
  )
  expect(report).toContain(
    'WARN apps/ui/AGENTS.md: Codex guidance chain (AGENTS.md + apps/AGENTS.md + apps/ui/AGENTS.md)',
  )
  expect(report).not.toContain('24,000-byte per-file limit')
  expect(report).toContain(
    'WARN apps: Pack react is selected at the root and in scope apps.',
  )
  expect(report).toContain(
    'WARN apps/ui: Pack react is selected in nested scopes apps and apps/ui.',
  )

  put(
    cwd,
    'apps/ui/AGENTS.md',
    read(cwd, 'apps/ui/AGENTS.md') + 'é'.repeat(16385),
  )
  const larger = success(cwd, 'doctor')
  expect(larger).toMatch(
    /WARN apps\/ui\/AGENTS\.md: \d+ bytes exceeds Antigravity's 24,000-byte per-file limit/,
  )
  expect(larger).toMatch(
    /WARN apps\/ui\/AGENTS\.md: \d+ bytes exceeds Codex's 32,768-byte default/,
  )
  rmSync(join(cwd, 'apps/ui'), { recursive: true })
  const missing = run(cwd, 'doctor')
  expect(missing.code).toBe(1)
  expect(missing.stdout).toContain(
    'FAIL apps/ui: Scope directory "apps/ui" does not exist',
  )
  expect(missing.stdout).toContain(
    'OK apps/AGENTS.md: Generated guidance matches the rules and pins.',
  )
  success(cwd, 'scope', 'remove', 'apps/ui')
  success(cwd, 'doctor')
})

test('sync and removal refuse to overwrite edits to scoped guidance', async () => {
  const cwd = fixture()
  mkdirSync(join(cwd, 'frontend'))
  put(
    cwd,
    'atlas.json',
    '{"schema":1,"packs":{},"scopes":{"frontend":{"packs":{}}}}\n',
  )
  success(cwd, 'sync')
  const file = 'frontend/AGENTS.md'
  const original = read(cwd, file)
  put(
    cwd,
    file,
    original.replace('<!-- atlas:end -->', 'Hand edit\n<!-- atlas:end -->'),
  )
  const refusal = run(cwd, 'scope', 'remove', 'frontend')
  expect(refusal.stderr).toContain(
    'Move those edits into .atlas/scopes/frontend/*.md',
  )
  expect(read(cwd, file)).toContain('Hand edit\n<!-- atlas:end -->')
  expect(read(cwd, 'atlas.json')).toContain('"frontend"')
  put(cwd, file, original)
  put(cwd, '.atlas/scopes/frontend/local.md', 'New instructions.\n')

  const project = createProject(cwd, 'project', undefined, (path) => {
    if (path === join(cwd, file)) put(cwd, file, 'Concurrent authored edit.\n')
  })
  await expect(syncProject(project)).rejects.toThrow(
    'frontend/AGENTS.md changed during sync.',
  )
  expect(read(cwd, file)).toBe('Concurrent authored edit.\n')
  success(cwd, 'sync')
  expect(read(cwd, file)).toStartWith(
    'Concurrent authored edit.\n\n<!-- atlas:begin',
  )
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

test('a scoped Claude bridge does not overwrite a Claude file that arrives during sync', async () => {
  const cwd = fixture()
  const authored = '# Authored Claude guide\n\n@../AGENTS.md\n'
  mkdirSync(join(cwd, 'frontend'))
  put(
    cwd,
    'atlas.json',
    '{"schema":1,"packs":{},"scopes":{"frontend":{"packs":{}}}}\n',
  )
  const project = createProject(cwd, 'project', undefined, (path) => {
    if (path === join(cwd, 'frontend/CLAUDE.md'))
      put(cwd, 'frontend/.claude/CLAUDE.md', authored)
  })
  await expect(syncProject(project)).rejects.toThrow(
    'frontend/CLAUDE.md changed during sync.',
  )
  expect(existsSync(join(cwd, 'frontend/CLAUDE.md'))).toBe(false)
  expect(read(cwd, 'frontend/.claude/CLAUDE.md')).toBe(authored)
  success(cwd, 'sync')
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

test('rejects scope paths in registry skill directories and reports case-only duplicates', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":1,"packs":{}}\n')
  for (const route of [
    '.kiro/skills',
    '.gemini/config/skills',
    '.cline/skills',
    '.config/opencode/skills',
    '.github/skills',
  ]) {
    const directory = join(route, 'sample')
    put(cwd, join(directory, 'SKILL.md'), '# Keep this skill\n')
    expect(run(cwd, 'add', 'core', '--path', directory).stderr).toContain(
      'outside host skill directories',
    )
    expect(existsSync(join(cwd, directory, 'AGENTS.md'))).toBe(false)
  }
  mkdirSync(join(cwd, 'Frontend'))
  success(cwd, 'add', 'core', '--path', 'Frontend')
  expect(run(cwd, 'add', 'core', '--path', 'frontend').stderr).toContain(
    'differs only in case from "Frontend"',
  )
})

test('doctor uses and names only the active Codex file at each chain level', () => {
  const cwd = fixture()
  put(
    cwd,
    'atlas.json',
    '{"schema":1,"packs":{},"scopes":{"apps/ui":{"packs":{}}}}\n',
  )
  mkdirSync(join(cwd, 'apps/ui'), { recursive: true })
  put(cwd, 'AGENTS.md', 'a'.repeat(19000) + '\n')
  put(cwd, 'AGENTS.override.md', 'root override\n')
  put(cwd, 'apps/AGENTS.md', 'unused')
  put(cwd, 'apps/AGENTS.override.md', 'b'.repeat(32768) + '\n')
  put(cwd, 'apps/ui/AGENTS.override.md', '')
  success(cwd, 'sync')
  const report = success(cwd, 'doctor')
  expect(report).toContain(
    'Codex guidance chain (AGENTS.override.md + apps/AGENTS.override.md + apps/ui/AGENTS.md)',
  )
})
