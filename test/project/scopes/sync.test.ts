import { rmSync, existsSync, mkdirSync, symlinkSync, linkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import { terminalSymbols } from '../../../src/terminal/index.ts'
import { createProject, syncProject } from '../../../src/project/index.ts'
import { diagnosticRow, scopesSupport, shownPath } from '../../support/index.ts'

const { removeFixtures, fixture, put, success, read, run } = scopesSupport

afterEach(removeFixtures)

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

  expect(diagnosis).toMatch(
    diagnosticRow(
      'ok',
      'control-plane/AGENTS.md',
      'Generated guidance matches the rules and pins.',
    ),
  )

  expect(diagnosis).toMatch(
    diagnosticRow(
      'ok',
      'control-plane/CLAUDE.md',
      'Imports control-plane/AGENTS.md.',
    ),
  )

  expect(diagnosis).toMatch(
    diagnosticRow(
      'ok',
      'apps/web/.claude/CLAUDE.md',
      'Imports apps/web/AGENTS.md.',
    ),
  )

  expect(diagnosis).not.toContain('  ! ')
  expect(success(cwd, 'sync')).toContain('Guidance is up to date.')

  put(cwd, 'control-plane/CLAUDE.md', 'Use `@AGENTS.md` as a code example.\n')

  expect(run(cwd, 'doctor').stdout).toMatch(
    diagnosticRow('fail', 'control-plane/CLAUDE.md', 'Add @AGENTS.md'),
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

  expect(run(cwd, 'sync').stderr).toContain(
    `Project destination ${shownPath(rules)} is a symlink. Replace the link before running Atlas.`,
  )

  rmSync(rules)

  rmSync(join(cwd, 'frontend'), { recursive: true })
  symlinkSync(outside, join(cwd, 'frontend'), 'dir')

  expect(run(cwd, 'sync').stderr).toContain(
    `Project destination ${shownPath(join(cwd, 'frontend'))} is a symlink. Replace the link before running Atlas.`,
  )

  expect(existsSync(join(outside, 'AGENTS.md'))).toBe(false)
  expect(existsSync(join(cwd, 'AGENTS.md'))).toBe(false)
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
  expect(success(cwd, 'doctor')).not.toContain('  ! ')

  expect(success(cwd, 'update')).toBe(
    `${terminalSymbols().ok} Updated 1 pack pin and synced guidance.\n  one/team/review  1.0.0 ${terminalSymbols().next} 2.0.0  major  1 changed ${terminalSymbols().info} 0 bytes\n  two/team/review  2.0.0 ${' '.repeat(Bun.stringWidth(terminalSymbols().next) + 8)}current\n`,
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
