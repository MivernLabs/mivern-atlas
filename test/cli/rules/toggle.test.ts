import { afterEach, expect, test } from 'bun:test'
import { guidanceDigest } from '../../../src/lock/index.ts'
import {
  fixture,
  put,
  read,
  removeFixtures,
  run,
} from '../../support/scopes.ts'
import { rules } from './support.ts'

afterEach(removeFixtures)

const heading = 'Spacing within functions'
const scope = 'apps/web'

function project() {
  const cwd = fixture()
  const markdown = '# Review\n\n## Examples\n\nOne.\n\n## Examples\n\nTwo.\n'
  put(cwd, 'team/review/1.0.0.md', markdown)
  put(cwd, scope + '/placeholder', '')

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      sources: { team: './team' },
      packs: {
        core: '1.2.0',
        'team/review': { version: '1.0.0', sha256: guidanceDigest(markdown) },
      },
      scopes: { [scope]: { packs: { core: '1.2.0' } } },
    }),
  )

  expect(run(cwd, 'sync').code).toBe(0)

  return cwd
}

test('disables and restores a root section through the staged write path', () => {
  const cwd = project()
  const before = read(cwd, 'AGENTS.md')
  const lock = read(cwd, 'atlas.lock.json')
  const scoped = read(cwd, scope + '/AGENTS.md')

  const args = ['core', heading, '--json']
  const disabled = rules(cwd, ['disable', ...args])

  expect(disabled).toMatchObject({ code: 0, stderr: '' })
  const after = read(cwd, 'AGENTS.md')

  expect(JSON.parse(disabled.stdout)).toEqual({
    pack: 'core',
    version: '1.2.0',
    heading,
    occurrence: null,
    enabled: false,
    changed: true,
    bytes: expect.any(Number),
    file: { path: 'AGENTS.md', bytes: Buffer.byteLength(after) },
  })

  expect(after).not.toContain('## ' + heading)
  expect(read(cwd, scope + '/AGENTS.md')).toBe(scoped)
  expect(read(cwd, 'atlas.lock.json')).toBe(lock)

  const manifest = read(cwd, 'atlas.json')
  expect(JSON.parse(manifest).disabled).toEqual({ core: [heading] })

  expect(JSON.parse(rules(cwd, ['disable', ...args]).stdout).changed).toBe(
    false,
  )

  expect(read(cwd, 'atlas.json')).toBe(manifest)

  const enabled = rules(cwd, ['enable', 'core', heading])
  expect(enabled.stdout).toContain('✓ Enabled core › Spacing within functions')
  expect(enabled.stdout).toContain('of 32,768 bytes (Codex default)')
  expect(read(cwd, 'AGENTS.md')).toBe(before)
  expect(JSON.parse(read(cwd, 'atlas.json')).disabled).toBeUndefined()

  expect(rules(cwd, ['enable', 'core', heading]).stdout).toContain(
    'Nothing changed.',
  )
})

test('edits a configured scope and the personal profile independently', () => {
  const cwd = project()
  const before = read(cwd, 'AGENTS.md')

  const result = rules(cwd, [
    'disable',
    'core',
    heading,
    '--path',
    scope,
    '--json',
  ])

  expect(result.code).toBe(0)
  expect(JSON.parse(result.stdout).file.path).toBe(scope + '/AGENTS.md')

  expect(JSON.parse(read(cwd, 'atlas.json')).scopes[scope].disabled).toEqual({
    core: [heading],
  })

  expect(read(cwd, 'AGENTS.md')).toBe(before)

  const home = fixture()

  put(
    home,
    '.atlas/atlas.json',
    '{"schema":2,"hosts":["codex"],"packs":{"core":"1.2.0"}}',
  )

  const profile = rules(cwd, [
    'disable',
    'core',
    heading,
    '--scope',
    'user',
    '--home',
    home,
    '--json',
  ])

  expect(profile).toMatchObject({ code: 0, stderr: '' })
  expect(JSON.parse(profile.stdout).file.path).toBe('~/.codex/AGENTS.md')

  expect(JSON.parse(read(home, '.atlas/atlas.json')).disabled).toEqual({
    core: [heading],
  })

  expect(read(home, '.codex/AGENTS.md')).not.toContain('## ' + heading)
})

test('reports missing operands, unknown selections and ambiguous headings', () => {
  const cwd = project()
  const before = read(cwd, 'atlas.json')

  expect(rules(cwd, ['disable', 'core']).code).toBe(2)

  expect(
    rules(cwd, ['disable', 'core', heading, '--occurrence', '1e0']).code,
  ).toBe(2)

  for (const [pack, heading, error, suggestion] of [
    [
      'cor',
      'Tests',
      'This project does not select "cor".',
      'Did you mean "core"?',
    ],
    [
      'core',
      'Spacing in functions',
      'core 1.2.0 has no section "Spacing in functions".',
      'Did you mean "Spacing within functions"?',
    ],
    [
      'team/review',
      'Examples',
      'team/review 1.0.0 has 2 sections named "Examples".',
      'Add --occurrence 1 or --occurrence 2.',
    ],
  ] as const) {
    const result = rules(cwd, ['disable', pack, heading])

    expect(result.code).toBe(1)
    expect(result.stderr).toContain(error)
    expect(result.stderr).toContain(suggestion)
  }

  expect(read(cwd, 'atlas.json')).toBe(before)

  const disabled = rules(cwd, [
    'disable',
    'team/review',
    'examples',
    '--occurrence',
    '2',
    '--json',
  ])

  expect(disabled.code).toBe(0)

  expect(JSON.parse(disabled.stdout)).toMatchObject({
    heading: 'Examples',
    occurrence: 2,
    changed: true,
  })

  expect(read(cwd, 'AGENTS.md')).toContain('One.')
  expect(read(cwd, 'AGENTS.md')).not.toContain('Two.')
})

test('clears stale and ambiguous stored entries before resolving headings', () => {
  const cwd = project()
  const manifest = JSON.parse(read(cwd, 'atlas.json'))

  manifest.disabled = {
    'team/review': ['Examples', { heading: '-Gone', occurrence: 4 }],
  }

  put(cwd, 'atlas.json', JSON.stringify(manifest))

  for (const argv of [['--occurrence', '4', '--', '-Gone'], ['Examples']]) {
    const enabled = rules(cwd, ['enable', '--json', 'team/review', ...argv])
    expect(enabled.code).toBe(0)

    expect(JSON.parse(enabled.stdout)).toMatchObject({
      bytes: 0,
      enabled: true,
      changed: true,
    })
  }

  expect(JSON.parse(read(cwd, 'atlas.json')).disabled).toBeUndefined()
})

test('leaves the manifest and guidance alone when the write plan refuses an edit', () => {
  const cwd = project()
  const manifest = read(cwd, 'atlas.json')
  const guidance = read(cwd, 'AGENTS.md').replace('# Core', '# Edited Core')
  put(cwd, 'AGENTS.md', guidance)

  expect(rules(cwd, ['disable', 'core', heading]).code).toBe(1)
  expect(read(cwd, 'atlas.json')).toBe(manifest)
  expect(read(cwd, 'AGENTS.md')).toBe(guidance)
})

test('labels the Codex chain and warns when the scoped file exceeds Antigravity’s limit', () => {
  const cwd = project()
  put(cwd, '.git/marker', '')
  const rootSize = Buffer.byteLength(read(cwd, 'AGENTS.md'))
  const path = scope + '/AGENTS.md'
  put(cwd, path, 'Authored.\n'.repeat(1100) + read(cwd, path))

  const result = rules(cwd, ['disable', 'core', heading, '--path', scope])
  const chainSize = rootSize + Buffer.byteLength(read(cwd, path))

  expect(result.code).toBe(0)

  expect(result.stdout).toContain(
    `${path} · ${chainSize.toLocaleString('en-US')} of 32,768 bytes (Codex chain, default)`,
  )

  expect(result.stderr).toContain(
    `Antigravity truncates ${path} at its 24,000-byte limit.`,
  )
})

test('reports a unique resolved section without an occurrence', () => {
  const cwd = project()

  const result = rules(cwd, [
    'disable',
    'core',
    heading,
    '--occurrence',
    '1',
    '--json',
  ])

  expect(result.code).toBe(0)
  expect(JSON.parse(result.stdout).occurrence).toBeNull()
  expect(JSON.parse(read(cwd, 'atlas.json')).disabled.core).toEqual([heading])
})
