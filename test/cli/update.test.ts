import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { cliSupport } from '../support/index.ts'

const { fixture, run, removeFixtures } = cliSupport

afterEach(removeFixtures)

test('previews root and scoped pins without writing, then updates only requested pins', () => {
  const cwd = fixture()

  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'add', 'core@1.0.0').code).toBe(0)
  expect(run(cwd, 'add', 'typescript').code).toBe(0)
  mkdirSync(join(cwd, 'web'))
  expect(run(cwd, 'add', 'core@1.1.0', '--path', 'web').code).toBe(0)

  const files = ['atlas.json', 'atlas.lock.json', 'AGENTS.md', 'web/AGENTS.md']

  const snapshot = () =>
    files.map((file) => readFileSync(join(cwd, file), 'utf8'))

  const before = snapshot()
  const state = readdirSync(join(cwd, '.atlas'))

  const preview = run(cwd, 'update', '--dry-run')
  expect(preview.code).toBe(0)
  expect(preview.stdout).toContain('Would update 2 pack pins.')
  expect(preview.stdout).toMatch(/core +1\.0\.0 .+ 1\.2\.0 +minor/)
  expect(preview.stdout).toMatch(/typescript +\d+\.\d+\.\d+ +current/)
  expect(preview.stderr).toBe('')

  const structured = run(cwd, 'update', 'core', '--dry-run', '--json')
  expect(structured.code).toBe(0)
  expect(structured.stderr).toBe('')

  expect(JSON.parse(structured.stdout)).toEqual([
    { name: 'core', scope: null, from: '1.0.0', to: '1.2.0', bump: 'minor' },
    { name: 'core', scope: 'web', from: '1.1.0', to: '1.2.0', bump: 'minor' },
  ])

  expect(snapshot()).toEqual(before)
  expect(readdirSync(join(cwd, '.atlas'))).toEqual(state)

  expect(run(cwd, 'update', 'core', '--path', 'web').code).toBe(0)
  const manifest = JSON.parse(snapshot()[0]!)
  expect(manifest.packs.core).toBe('1.0.0')
  expect(manifest.scopes.web.packs.core).toBe('1.2.0')
  expect(snapshot()[2]).toBe(before[2])

  const checked = run(cwd, 'update', '--path', 'web', '--dry-run')
  expect(checked.stdout).toContain('Checked pack pins are current')

  expect(run(cwd, 'update', '--path', 'web').stdout).toContain(
    'Checked pack pins are current',
  )

  expect(run(cwd, 'update', 'core').stdout).toContain('Updated 1 pack pin')
  expect(JSON.parse(snapshot()[0]!).packs.core).toBe('1.2.0')
})

test('rejects unselected names before applying any update', () => {
  const cwd = fixture()

  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'add', 'core@1.0.0').code).toBe(0)
  const manifest = join(cwd, 'atlas.json')
  const before = readFileSync(manifest, 'utf8')

  const error = run(cwd, 'update', 'core', 'cor')
  expect(error.code).toBe(1)
  expect(error.stdout).toBe('')
  expect(error.stderr).toContain('Did you mean core?')
  expect(error.stderr).toContain('atlas update --dry-run')

  const unknown = run(cwd, 'update', 'reactt')
  expect(unknown.code).toBe(1)
  expect(unknown.stderr).toContain('Did you mean react?')
  expect(readFileSync(manifest, 'utf8')).toBe(before)
  expect(run(cwd, 'update', '--scope', 'user', '--path', 'web').code).toBe(2)
})

test('names update in misplaced option advice', () => {
  const result = run(fixture(), 'init', '--json')
  expect(result.code).toBe(2)
  expect(result.stderr).toContain('--json works with atlas update,')
  expect(result.stderr).not.toContain('[pack...]')
})
