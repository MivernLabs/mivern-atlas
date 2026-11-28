import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import { scopesSupport } from '../../support/index.ts'

const { removeFixtures, fixture, put, success, read } = scopesSupport

afterEach(removeFixtures)

const bridge = '<!-- Atlas scope bridge -->\n@AGENTS.md\n'

function project() {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')
  put(cwd, 'web/notes.md', 'Web notes.\n')
  success(cwd, 'add', 'react', '--path', 'web')
  expect(read(cwd, 'web/CLAUDE.md')).toBe(bridge)

  return cwd
}

test.each([
  ['with records', false],
  ['without records', true],
])(
  'scope removal %s keeps the bridge when AGENTS.md keeps authored text',
  (_, clone) => {
    const cwd = project()
    const generated = read(cwd, 'web/AGENTS.md')
    put(cwd, 'web/AGENTS.md', 'Authored web notes.\n\n' + generated)
    success(cwd, 'sync')

    if (clone) rmSync(join(cwd, '.atlas/scope-installs.json'))

    const removed = success(cwd, 'scope', 'remove', 'web')
    expect(removed).toContain('Kept web/AGENTS.md with authored content.')

    expect(removed).toContain(
      'Kept web/CLAUDE.md because Atlas kept web/AGENTS.md, which it imports.',
    )

    expect(read(cwd, 'web/CLAUDE.md')).toBe(bridge)
    expect(read(cwd, 'web/AGENTS.md')).toStartWith('Authored web notes.\n')
    expect(read(cwd, 'web/AGENTS.md')).not.toContain('atlas:begin')
  },
)

test.each([
  ['with records', false],
  ['without records', true],
])(
  'scope removal %s deletes the generated bridge when AGENTS.md is absent',
  (_, clone) => {
    const cwd = project()
    rmSync(join(cwd, 'web/AGENTS.md'))

    if (clone) rmSync(join(cwd, '.atlas/scope-installs.json'))

    const removed = success(cwd, 'scope', 'remove', 'web')
    expect(removed).toContain('Deleted web/CLAUDE.md.')
    expect(removed).not.toContain('kept web/AGENTS.md')
    expect(removed).not.toContain('Kept web/AGENTS.md')
    expect(existsSync(join(cwd, 'web/CLAUDE.md'))).toBe(false)
    expect(read(cwd, 'web/notes.md')).toBe('Web notes.\n')
  },
)
