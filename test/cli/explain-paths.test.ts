import { mkdirSync, renameSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { explain } from '../../src/explain/index.ts'
import { portablePath } from '../../src/files/index.ts'

import { removeFixtures } from '../support/cli.ts'
import { explainFixture, explanationJson, put } from '../support/explain.ts'

afterEach(removeFixtures)

test('ignores a personal manifest during project discovery and preserves legacy project lookup', async () => {
  const { cwd, home, invoke } = explainFixture()
  const manifest = JSON.stringify({ schema: 2, packs: {} })

  put(home, '.atlas/atlas.json', manifest)
  put(cwd, 'work/index.ts', 'export {}\n')

  const missing = invoke(['explain', 'work'])

  expect(missing.code).toBe(1)
  expect(missing.stderr).toContain('No Atlas project contains that path.')

  put(cwd, '.atlas/atlas.json', manifest)
  put(cwd, 'work/.atlas', 'A file at this level.\n')

  const result = await explain({
    cwd,
    home,
    path: 'work/index.ts',
    hosts: ['codex'],
  })

  expect(result.scope).toBe('project')
  expect(result.folder).toBeNull()
  expect(result.hosts[0]?.files).toEqual([])

  expect(invoke(['explain', 'work', '--host', 'codex']).stdout).toContain(
    'No guidance files.',
  )
})

test('rejects a file used as a directory, a missing user path and a path loop', async () => {
  const { cwd, home, invoke } = explainFixture()

  put(cwd, 'file.txt', 'An ordinary file.\n')
  put(home, '.atlas/atlas.json', JSON.stringify({ schema: 2, packs: {} }))
  const paths = ['file.txt/child', 'missing']

  if (process.platform !== 'win32') {
    symlinkSync('loop', join(cwd, 'loop'))
    paths.push('loop')
  }

  for (const path of paths) {
    for (const options of [[], ['--scope', 'user']]) {
      const result = invoke(['explain', path, ...options, '--json'])

      expect(result.code).toBe(1)
      expect(result.stderr).toContain('Expected an existing file or directory')
      expect(result.stderr).not.toContain('Report this error')
    }
  }

  const hidden = 'name\twith-tab'
  await expect(explain({ cwd, path: hidden })).rejects.toThrow(hidden)
  expect(invoke(['explain', hidden]).stderr).not.toContain(hidden)
})

test('continues when ordinary files obstruct host skill prefixes', () => {
  const { cwd, invoke } = explainFixture()

  expect(invoke(['init']).code).toBe(0)

  put(
    cwd,
    'skill/SKILL.md',
    '---\nname: review-check\ndescription: Review project changes.\n---\n',
  )

  expect(invoke(['skill', 'add', './skill', '--host', 'kiro']).code).toBe(0)
  renameSync(join(cwd, '.kiro'), join(cwd, 'saved-kiro'))

  for (const prefix of ['.kiro', '.agents', '.claude']) {
    put(cwd, prefix, 'An ordinary file.\n')
  }

  const result = explanationJson(
    invoke(['explain', '--host', 'kiro', '--host', 'cursor', '--json']),
  )

  expect(result.hosts.every(({ skills }) => skills.length === 0)).toBe(true)

  expect(
    result.hosts.find(({ id }) => id === 'kiro')?.diagnostics,
  ).toContainEqual({
    path: '.kiro/skills/review-check',
    message: 'Could not read the skill path.',
  })
})

test.skipIf(process.platform === 'win32')(
  'reads linked guidance below a scope and diagnoses unusable entries',
  () => {
    const { cwd, invoke } = explainFixture()
    const web = join(cwd, 'web')
    const text = '# Read the café guide.\n'

    put(
      cwd,
      'atlas.json',
      JSON.stringify({ schema: 2, packs: {}, scopes: { web: { packs: {} } } }),
    )

    put(cwd, 'AGENTS.md', '# Root\n')
    put(cwd, 'web/AGENTS.md', '# Web\n')
    put(cwd, 'web/src/docs/claude.md', text)
    mkdirSync(join(web, 'src/AGENTS.override.md'))
    symlinkSync('docs/claude.md', join(web, 'src/AGENTS.md'))
    symlinkSync('docs/claude.md', join(web, 'src/CLAUDE.md'))
    symlinkSync('missing', join(web, 'CLAUDE.md'))
    symlinkSync('AGENTS.md', join(web, 'GEMINI.md'))
    mkdirSync(join(web, 'src/GEMINI.md'))
    mkdirSync(join(web, 'src/.claude/CLAUDE.md'), { recursive: true })
    mkdirSync(join(web, 'more/AGENTS.md'), { recursive: true })
    symlinkSync('AGENTS.md', join(web, 'more/CLAUDE.md'))
    symlinkSync('AGENTS.md', join(cwd, 'GEMINI.md'))

    const result = explanationJson(invoke(['explain', 'web/src', '--json']))
    const host = (id: string) => result.hosts.find((item) => item.id === id)

    expect(host('codex')?.files).toContainEqual({
      path: 'web/src/AGENTS.md',
      bytes: Buffer.byteLength(text),
      group: null,
      discovery: 'automatic',
    })

    expect(host('codex')?.diagnostics.map(({ path }) => path)).toContain(
      'web/src/AGENTS.override.md',
    )

    expect(host('claude')?.files.map(({ path }) => path)).toContain(
      'web/src/CLAUDE.md',
    )

    expect(host('claude')?.diagnostics.map(({ path }) => path)).toEqual([
      'web/CLAUDE.md',
      'web/src/.claude/CLAUDE.md',
    ])

    expect(
      host('gemini')?.files.map(({ path, discovery }) => [path, discovery]),
    ).toContainEqual(['web/AGENTS.md', 'automatic'])

    expect(host('gemini')?.diagnostics.map(({ path }) => path)).toContain(
      'web/src/GEMINI.md',
    )

    expect(host('antigravity')?.budgets).toContainEqual({
      files: ['GEMINI.md'],
      limit: 24_000,
      bytes: 7,
      over: false,
    })

    const other = explanationJson(
      invoke(['explain', 'web/more', '--host', 'claude', '--json']),
    )

    expect(other.hosts[0]?.diagnostics.map(({ path }) => path)).toContain(
      'web/more/CLAUDE.md',
    )

    expect(other.hosts[0]?.files.map(({ path }) => path)).not.toContain(
      'web/more/CLAUDE.md',
    )
  },
)

test('skips atlas.json directories while locating the project manifest', () => {
  const { cwd, home, invoke } = explainFixture()

  mkdirSync(join(home, 'atlas.json'))
  mkdirSync(join(cwd, 'work/atlas.json'), { recursive: true })
  put(cwd, 'work/src/index.ts', 'export {}\n')
  put(cwd, 'atlas.json', JSON.stringify({ schema: 2, packs: {} }))

  const result = explanationJson(
    invoke(['explain', 'work/src/index.ts', '--host', 'claude', '--json']),
  )

  expect(result.root).toBe(portablePath(cwd))
})

test.skipIf(process.platform === 'win32')(
  'associates a Claude link with root guidance when AGENTS.md is also a link',
  () => {
    const { cwd, invoke } = explainFixture()
    const guide = '# Root guidance\n'

    put(cwd, 'atlas.json', JSON.stringify({ schema: 2, packs: {} }))
    put(cwd, 'docs/guide.md', guide)
    symlinkSync('docs/guide.md', join(cwd, 'AGENTS.md'))
    symlinkSync('AGENTS.md', join(cwd, 'CLAUDE.md'))

    const result = explanationJson(
      invoke(['explain', '--host', 'claude', '--json']),
    )

    expect(result.hosts[0]?.files).toEqual([
      {
        path: 'CLAUDE.md',
        bytes: Buffer.byteLength(guide),
        group: 0,
        discovery: 'automatic',
      },
    ])
  },
)
