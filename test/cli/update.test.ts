import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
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

  const structured = run(cwd, 'update', '--dry-run', '--json')
  expect(structured.code).toBe(0)
  expect(structured.stderr).toBe('')

  expect(JSON.parse(structured.stdout)).toEqual([
    { name: 'core', scope: null, from: '1.0.0', to: '1.2.0', bump: 'minor' },
    { name: 'typescript', scope: null, from: '1.1.0', to: '1.1.0', bump: null },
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
  expect(unknown.stderr).not.toContain('Did you mean')

  const available = run(cwd, 'update', 'typescript')
  expect(available.code).toBe(1)

  expect(available.stderr).toContain(
    'atlas.json has no pin for this pack in the root or any scope.',
  )

  expect(available.stderr).toContain('Run atlas add typescript to select it.')
  expect(available.stderr).not.toContain('typescript-classes')

  expect(readFileSync(manifest, 'utf8')).toBe(before)
  expect(run(cwd, 'update', '--scope', 'user', '--path', 'web').code).toBe(2)
})

test('names update in misplaced option advice', () => {
  const result = run(fixture(), 'init', '--json')
  expect(result.code).toBe(2)

  expect(result.stderr).toContain(
    '--json works with atlas import, atlas update,',
  )

  expect(result.stderr).not.toContain('[<pack>...]')
})

test('uses the personal manifest in unselected pack advice', () => {
  const cwd = fixture()
  const home = fixture()
  const profile = ['--scope', 'user', '--home', home]
  expect(run(cwd, 'init', ...profile).code).toBe(0)

  const result = run(cwd, 'update', 'typescript', ...profile)
  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    '~/.atlas/atlas.json has no pin for this pack.',
  )

  expect(result.stderr).toMatch(
    /Run atlas add typescript --scope user --home .+ to select it/,
  )
})

test('checks unmodified pins outside a scoped preview', () => {
  const cwd = fixture()
  const catalog = join(cwd, 'catalog', 'notes')
  mkdirSync(catalog, { recursive: true })
  mkdirSync(join(cwd, 'web'))
  const notes = join(catalog, '1.0.0.md')
  writeFileSync(notes, '# Notes')
  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'source', 'add', 'team', 'catalog').code).toBe(0)
  expect(run(cwd, 'add', 'team/notes').code).toBe(0)
  expect(run(cwd, 'add', 'core@1.0.0', '--path', 'web').code).toBe(0)
  writeFileSync(notes, '# Edited notes')

  const args = ['update', 'core', '--path', 'web']
  const preview = run(cwd, ...args, '--dry-run', '--json')
  expect(preview.code).toBe(1)
  expect(preview.stdout).toBe('')
  expect(preview.stderr).toContain('Local pack team/notes@1.0.0 changed')
  expect(run(cwd, ...args)).toEqual(preview)
})

test.each(['update', 'packs'])(
  'names an unknown scope before checking its directory with %s',
  (command) => {
    const cwd = fixture()
    expect(run(cwd, 'init').code).toBe(0)
    const result = run(cwd, command, '--path', 'nope')
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('Unknown scope "nope".')
    expect(result.stderr).toContain('Run atlas scope list to list scopes.')
    expect(result.stderr).not.toContain('atlas scope remove')
  },
)

test('rejects a differently cased update scope', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  mkdirSync(join(cwd, 'web'))
  expect(run(cwd, 'add', 'react', '--path', 'web').code).toBe(0)

  const result = run(cwd, 'update', '--path', 'WEB')
  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    'Scope "WEB" differs only in case from "web". Use "web".',
  )
})

test('preview and apply both verify the managed section', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'add', 'core@1.0.0').code).toBe(0)

  const path = join(cwd, 'AGENTS.md')
  const guidance = readFileSync(path, 'utf8')

  const edited = guidance.replace(
    '<!-- atlas:end -->',
    'Edited guidance.\n<!-- atlas:end -->',
  )

  writeFileSync(path, edited)
  const preview = run(cwd, 'update', '--dry-run', '--json')
  expect(preview.code).toBe(1)
  expect(preview.stdout).toBe('')
  expect(preview.stderr).toContain('The Atlas section in AGENTS.md was edited.')
  expect(run(cwd, 'update')).toEqual(preview)
  expect(readFileSync(path, 'utf8')).toBe(edited)
})

test('suggests adding a known local pack before updating it', () => {
  const cwd = fixture()
  const notes = join(cwd, 'catalog', 'notes')
  mkdirSync(notes, { recursive: true })
  writeFileSync(join(notes, '1.0.0.md'), '# Notes')
  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'source', 'add', 'team', 'catalog').code).toBe(0)

  const result = run(cwd, 'update', 'team/notes')
  expect(result.code).toBe(1)
  expect(result.stderr).toContain('Run atlas add team/notes to select it.')
})
