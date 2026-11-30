import { afterEach, expect, test } from 'bun:test'
import {
  createProject,
  prepareInteractiveUpdate,
} from '../../src/project/index.ts'
import { fixture, put, read, removeFixtures, run } from '../support/scopes.ts'

afterEach(removeFixtures)

// In the order of core's sections, as Atlas writes the list.
const disabled = {
  core: [{ heading: 'Data and security', occurrence: 1 }, 'Tests'],
}

const scoped = { react: ['Remote data'] }

function project() {
  const cwd = fixture()
  put(cwd, 'apps/web/placeholder', '')
  put(cwd, 'tools/placeholder', '')

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      packs: { core: '1.0.0' },
      disabled,
      scopes: {
        'apps/web': { packs: { react: '1.0.0' }, disabled: scoped },
        tools: { packs: { typescript: '1.0.0' } },
      },
    }),
  )

  expect(run(cwd, 'sync').code).toBe(0)

  return cwd
}

const manifest = (cwd: string) =>
  JSON.parse(read(cwd, 'atlas.json')) as {
    disabled?: unknown
    scopes?: Record<string, { disabled?: unknown }>
  }

test('add, update and scope remove keep disabled sections', () => {
  const cwd = project()

  expect(run(cwd, 'add', 'typescript').code).toBe(0)
  expect(run(cwd, 'add', 'typescript', '--path', 'apps/web').code).toBe(0)
  expect(manifest(cwd).disabled).toEqual(disabled)
  expect(manifest(cwd).scopes!['apps/web']!.disabled).toEqual(scoped)

  expect(run(cwd, 'update').code).toBe(0)
  expect(manifest(cwd).disabled).toEqual(disabled)
  expect(manifest(cwd).scopes!['apps/web']!.disabled).toEqual(scoped)

  expect(run(cwd, 'scope', 'remove', 'tools').code).toBe(0)
  expect(manifest(cwd).disabled).toEqual(disabled)
  expect(manifest(cwd).scopes!['apps/web']!.disabled).toEqual(scoped)
})

test('the update picker keeps disabled sections', async () => {
  const cwd = project()
  const session = await prepareInteractiveUpdate(createProject(cwd), {})

  expect(session.updates.length).toBeGreaterThan(0)
  await session.apply(new Set(session.updates), undefined)

  expect(manifest(cwd).disabled).toEqual(disabled)
  expect(manifest(cwd).scopes!['apps/web']!.disabled).toEqual(scoped)
})

test('writes atlas.json without a disabled field when no section is disabled', () => {
  const cwd = fixture()
  put(cwd, 'atlas.json', JSON.stringify({ schema: 2, packs: {} }))

  expect(run(cwd, 'add', 'core@1.0.0').code).toBe(0)

  expect(read(cwd, 'atlas.json')).toBe(
    JSON.stringify({ schema: 2, packs: { core: '1.0.0' } }, null, 2) + '\n',
  )
})

test('writes disabled lists in document order with unresolved entries last', () => {
  const cwd = fixture()

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      packs: { core: '1.2.0' },
      disabled: {
        core: ['Tests', 'Gone', 'Scope and compatibility', 'Also gone'],
      },
    }),
  )

  expect(run(cwd, 'add', 'typescript').code).toBe(0)

  expect(manifest(cwd).disabled).toEqual({
    core: ['Scope and compatibility', 'Tests', 'Gone', 'Also gone'],
  })

  expect(read(cwd, 'AGENTS.md')).toContain(
    '<!-- disabled: "Scope and compatibility", "Tests" -->',
  )
})

test('batch add and init on an existing manifest keep disabled sections', () => {
  const cwd = project()

  expect(run(cwd, 'add', 'typescript', 'zod').code).toBe(0)
  expect(manifest(cwd).disabled).toEqual(disabled)
  expect(manifest(cwd).scopes!['apps/web']!.disabled).toEqual(scoped)

  expect(run(cwd, 'init').code).toBe(0)
  expect(manifest(cwd).disabled).toEqual(disabled)
  expect(read(cwd, 'AGENTS.md')).toContain('<!-- disabled: ')
})
