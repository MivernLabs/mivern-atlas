import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { cliSupport } from '../support/index.ts'

const { fixture, run, removeFixtures } = cliSupport

afterEach(removeFixtures)

test('selects multiple packs in one scope and reports the selection once', () => {
  const cwd = fixture()

  expect(run(cwd, 'init').code).toBe(0)
  mkdirSync(join(cwd, 'web'))

  const result = run(cwd, 'add', 'react', 'typescript@1.0.0', '--path', 'web')
  expect(result.code).toBe(0)

  expect(result.stdout).toContain(
    'Selected react@1.0.0, typescript@1.0.0 for web and synced guidance.',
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
