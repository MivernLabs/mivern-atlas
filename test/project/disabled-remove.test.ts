import { afterEach, expect, test } from 'bun:test'
import { fixture, put, read, removeFixtures, run } from '../support/scopes.ts'

afterEach(removeFixtures)

function project() {
  const cwd = fixture()
  put(cwd, 'apps/web/placeholder', '')

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      packs: { core: '1.2.0', typescript: '1.1.0' },
      disabled: { core: ['Tests'], typescript: ['Runtime and style'] },
      scopes: {
        'apps/web': {
          packs: { react: '1.0.0', zod: '1.0.0' },
          disabled: { react: ['Remote data'] },
        },
      },
    }),
  )

  expect(run(cwd, 'sync').code).toBe(0)

  return cwd
}

const manifest = (cwd: string) => JSON.parse(read(cwd, 'atlas.json')) as unknown

test('remove deletes the pack entry from the root disabled object', () => {
  const cwd = project()

  expect(run(cwd, 'remove', 'core').code).toBe(0)

  expect(manifest(cwd)).toEqual({
    schema: 2,
    packs: { typescript: '1.1.0' },
    disabled: { typescript: ['Runtime and style'] },
    scopes: {
      'apps/web': {
        packs: { react: '1.0.0', zod: '1.0.0' },
        disabled: { react: ['Remote data'] },
      },
    },
  })

  expect(run(cwd, 'remove', 'typescript').code).toBe(0)

  expect(Object.keys(manifest(cwd) as object)).toEqual([
    'schema',
    'packs',
    'scopes',
  ])
})

test('remove --path deletes the entry from that scope only', () => {
  const cwd = project()

  expect(run(cwd, 'remove', 'react', '--path', 'apps/web').code).toBe(0)

  expect(manifest(cwd)).toEqual({
    schema: 2,
    packs: { core: '1.2.0', typescript: '1.1.0' },
    disabled: { core: ['Tests'], typescript: ['Runtime and style'] },
    scopes: { 'apps/web': { packs: { zod: '1.0.0' } } },
  })

  expect(run(cwd, 'doctor').code).toBe(0)
})

test('remove keeps disabled sections of other packs in a profile', () => {
  const home = fixture()

  put(
    home,
    '.atlas/atlas.json',
    JSON.stringify({
      schema: 2,
      hosts: ['codex'],
      packs: { core: '1.2.0', typescript: '1.1.0' },
      disabled: { core: ['Tests'] },
    }),
  )

  const scope = ['--scope', 'user', '--home', home]

  expect(run(home, 'remove', 'typescript', ...scope).code).toBe(0)

  expect(JSON.parse(read(home, '.atlas/atlas.json'))).toEqual({
    schema: 2,
    hosts: ['codex'],
    packs: { core: '1.2.0' },
    disabled: { core: ['Tests'] },
  })

  expect(run(home, 'remove', 'core', ...scope).code).toBe(0)

  expect(JSON.parse(read(home, '.atlas/atlas.json'))).toEqual({
    schema: 2,
    hosts: ['codex'],
    packs: {},
  })
})
