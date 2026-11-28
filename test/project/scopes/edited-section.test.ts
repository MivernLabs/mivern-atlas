import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import { scopesSupport } from '../../support/index.ts'

const { removeFixtures, fixture, put, success, run, read } = scopesSupport

afterEach(removeFixtures)

test('an edit to a scoped section that moves into the scope rules clears on the first live sync', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', '{"schema":2,"packs":{}}\n')
  put(cwd, '.atlas/scopes/web/a.md', 'Before.\n')
  mkdirSync(join(cwd, 'web'))
  success(cwd, 'add', 'react', '--path', 'web')
  const edited = read(cwd, 'web/AGENTS.md').replace('Before.', 'After.')
  put(cwd, 'web/AGENTS.md', edited)
  const refused = run(cwd, 'sync')
  expect(refused.code).toBe(1)

  expect(refused.stderr).toContain(
    'The Atlas section in web/AGENTS.md was edited.',
  )

  put(cwd, '.atlas/scopes/web/a.md', 'After.\n')
  expect(success(cwd, 'sync', '--dry-run')).toContain('Would sync guidance')
  const synced = run(cwd, 'sync')
  expect(synced.stderr).toBe('')
  expect(synced.code).toBe(0)
  expect(read(cwd, 'web/AGENTS.md')).toContain('After.')
  expect(read(cwd, 'web/AGENTS.md')).not.toBe(edited)
  expect(success(cwd, 'sync')).toContain('Guidance is up to date.')
  expect(run(cwd, 'doctor').code).toBe(0)
})
