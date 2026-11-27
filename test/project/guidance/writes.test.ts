import {
  mkdirSync,
  rmSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
  realpathSync,
  lstatSync,
  linkSync,
  existsSync,
  readdirSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { createProject, syncProject } from '../../../src/project/index.ts'
import {
  guidanceSupport,
  homesSupport,
  shownPath,
} from '../../support/index.ts'

const { fixture, homeFixture, runner, emptyProfile, userSection } =
  guidanceSupport

const { homeTest, test } = homesSupport

homeTest(
  'user write preflights all guides and honors the scope write lock',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const run = runner(cwd)
    const args = ['--scope', 'user', '--home', home]
    mkdirSync(join(home, '.codex'))
    mkdirSync(join(home, '.claude'))
    expect(run('init', ...args).code).toBe(0)
    const lock = join(home, '.atlas', '.write-lock')
    mkdirSync(lock)
    expect(run('sync', ...args).stderr).toContain('~/.atlas/.write-lock')
    rmSync(lock, { recursive: true })
    const agents = join(home, '.codex', 'AGENTS.md')
    const before = readFileSync(agents)
    const claude = join(home, '.claude', 'CLAUDE.md')

    writeFileSync(
      claude,
      readFileSync(claude, 'utf8').replace(
        '<!-- atlas:end -->',
        'Edited\n<!-- atlas:end -->',
      ),
    )

    expect(run('add', 'react', ...args).stderr).toContain(
      'The Atlas section in ~/.claude/CLAUDE.md was edited.',
    )

    expect(readFileSync(agents)).toEqual(before)

    expect(
      readFileSync(join(home, '.atlas', 'atlas.json'), 'utf8'),
    ).not.toContain('react')
  },
)

homeTest(
  'user sync follows in-home parent and leaf symlinks and reports both paths',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const run = runner(cwd)
    const scope = ['--scope', 'user', '--home', home]
    emptyProfile(home, ['codex'])
    const linked = join(home, '.codex/AGENTS.md')
    const dotfiles = join(home, 'dotfiles')
    const physical = join(dotfiles, 'private.md')
    mkdirSync(dotfiles)
    symlinkSync('dotfiles', join(home, '.codex'))
    symlinkSync('private.md', join(dotfiles, 'AGENTS.md'))
    writeFileSync(physical, '# Authored\n')
    // The report names the spelled path and the resolved file Atlas writes.
    const route = shownPath(`${linked} -> ${realpathSync(physical)}`)
    const preview = run('sync', ...scope, '--dry-run')
    expect(preview.code).toBe(0)
    expect(preview.stdout).toContain(route)
    expect(readFileSync(physical, 'utf8')).toBe('# Authored\n')
    const synced = run('sync', ...scope)
    expect(synced.code).toBe(0)
    expect(synced.stdout).toContain(route)

    expect(synced.stdout).toContain(
      shownPath(
        `${join(home, '.codex/config.toml')} -> ${join(realpathSync(dotfiles), 'config.toml')}`,
      ),
    )

    expect(lstatSync(linked).isSymbolicLink()).toBe(true)
    expect(readFileSync(physical, 'utf8')).toBe('# Authored\n\n' + userSection)

    expect(readFileSync(join(dotfiles, 'config.toml'), 'utf8')).toBe(
      'project_doc_max_bytes = 65536\n',
    )
  },
)

homeTest(
  'user sync refuses escaping leaf symlinks and hard-linked instruction files',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const run = runner(cwd)
    const scope = ['--scope', 'user', '--home', home]
    emptyProfile(home, ['claude'])
    mkdirSync(join(home, '.claude'))
    const file = join(home, '.claude/CLAUDE.md')
    const outside = join(cwd, 'outside.md')
    writeFileSync(outside, '# Keep this\n')
    symlinkSync(outside, file)
    const refused = run('sync', ...scope)
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain(shownPath(`${file} -> ${outside}`))
    expect(readFileSync(outside, 'utf8')).toBe('# Keep this\n')
    rmSync(file)
    linkSync(outside, file)
    const hardLinked = run('sync', ...scope)
    expect(hardLinked.code).toBe(1)
    expect(hardLinked.stderr).toContain('multiple hard links')
    expect(readFileSync(file, 'utf8')).toBe('# Keep this\n')
    expect(lstatSync(file).ino).toBe(lstatSync(outside).ino)
    expect(existsSync(join(home, '.atlas/atlas.lock.json'))).toBe(false)
  },
)

test('project sync preserves an AGENTS.md edit injected immediately before rename', async () => {
  const cwd = fixture()
  emptyProfile(cwd)
  const target = join(cwd, 'AGENTS.md')
  writeFileSync(target, '# Before\n')

  const project = createProject(cwd, 'project', undefined, () =>
    writeFileSync(target, '# Concurrent edit\n'),
  )

  await expect(syncProject(project)).rejects.toThrow(
    'AGENTS.md changed during sync. Rerun the command. Already written: none.',
  )

  expect(readFileSync(target, 'utf8')).toBe('# Concurrent edit\n')
  expect(existsSync(join(cwd, 'atlas.lock.json'))).toBe(false)
})

homeTest.each(['.claude/CLAUDE.md', '.codex/config.toml'])(
  'user sync stops at an edit to %s and reports earlier writes',
  async (changed) => {
    const cwd = fixture()
    const home = homeFixture()
    emptyProfile(home, ['claude', 'codex'])
    for (const dir of ['.claude', '.codex']) mkdirSync(join(home, dir))
    const target = join(home, changed)
    writeFileSync(target, '# Before\n')

    const project = createProject(cwd, 'user', home, (path) => {
      if (path === target) writeFileSync(target, '# Concurrent edit\n')
    })

    const written = changed.endsWith('.toml')
      ? '~/.codex/AGENTS.md, ~/.claude/CLAUDE.md'
      : '~/.codex/AGENTS.md'

    await expect(syncProject(project)).rejects.toThrow(
      `~/${changed} changed during sync. Rerun the command. Already written: ${written}.`,
    )

    expect(readFileSync(target, 'utf8')).toBe('# Concurrent edit\n')

    expect(readFileSync(join(home, '.codex/AGENTS.md'), 'utf8')).toBe(
      userSection,
    )

    if (changed.endsWith('.toml'))
      expect(readFileSync(join(home, '.claude/CLAUDE.md'), 'utf8')).toBe(
        userSection,
      )
    else expect(existsSync(join(home, '.codex/config.toml'))).toBe(false)

    expect(existsSync(join(home, '.atlas/atlas.lock.json'))).toBe(false)
  },
)

homeTest(
  'a Claude guide linked to the user manifest is rejected before reconciliation writes',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    emptyProfile(home, ['claude', 'codex'])
    const manifest = join(home, '.atlas/atlas.json')
    const original = readFileSync(manifest)
    mkdirSync(join(home, '.claude'))
    symlinkSync(manifest, join(home, '.claude/CLAUDE.md'))
    const result = runner(cwd)('sync', '--scope', 'user', '--home', home)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('overlaps Atlas state')
    expect(readFileSync(manifest)).toEqual(original)
    expect(readdirSync(join(home, '.atlas'))).toEqual(['atlas.json'])
    expect(existsSync(join(home, '.codex'))).toBe(false)
  },
)

homeTest(
  'refuses guidance aliased to .rules or to a second planned guide',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    emptyProfile(home, ['claude', 'codex'])
    mkdirSync(join(home, '.codex'))
    mkdirSync(join(home, '.claude'))
    const linked = join(home, '.claude/CLAUDE.md')
    const args = ['sync', '--scope', 'user', '--home', home]

    for (const [alias, message] of [
      ['.rules', 'Refusing reserved destination'],
      ['.codex/AGENTS.md', 'Multiple planned destinations'],
    ] as const) {
      const file = join(home, alias)
      writeFileSync(file, '# My instructions\n')
      symlinkSync(file, linked)
      const result = runner(cwd)(...args)
      expect(result.code).toBe(1)
      expect(result.stderr).toContain(message)
      expect(readFileSync(file, 'utf8')).toBe('# My instructions\n')
      expect(existsSync(join(home, '.codex/config.toml'))).toBe(false)
      rmSync(linked)
    }
  },
)
