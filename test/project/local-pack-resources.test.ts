import { mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { expectNoOutput, fixture, run, success } = skillsSupport

function localPack(kind: 'instructions' | 'skill', path: string) {
  const cwd = fixture()
  const pack = join(cwd, 'catalog/notes')
  const descriptor = join(pack, '1.0.0.json')

  success(cwd, 'init')
  mkdirSync(pack, { recursive: true })

  writeFileSync(
    descriptor,
    JSON.stringify({
      schema: 1,
      name: 'notes',
      version: '1.0.0',
      resources: [{ kind, path }],
    }),
  )

  success(cwd, 'source', 'add', 'team', './catalog')

  return { cwd, pack, descriptor }
}

test('pack add names a missing instructions file and its descriptor', () => {
  const { cwd, pack, descriptor } = localPack('instructions', 'rules.md')
  const path = join(pack, 'rules.md')

  for (const request of ['team/notes', 'team/notes@1.0.0']) {
    const result = run(cwd, 'add', request)

    expect(result.code).toBe(1)

    expect(result.stderr).toContain(
      `Cannot find the instructions file "${shownPath(path)}" listed in pack descriptor "${shownPath(descriptor)}". Restore the file or correct its path in the descriptor.`,
    )

    expectNoOutput(result, 'Report this error')
    expectNoOutput(result, 'ENOENT')
  }
})

test('pack add names an instructions path that has a file in place of a folder', () => {
  const { cwd, pack, descriptor } = localPack('instructions', 'rules/notes.md')
  writeFileSync(join(pack, 'rules'), '')

  const result = run(cwd, 'add', 'team/notes')

  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    `Cannot find the instructions file "${shownPath(join(pack, 'rules/notes.md'))}" listed in pack descriptor "${shownPath(descriptor)}".`,
  )

  expectNoOutput(result, 'Report this error')
})

for (const [kind, resource, label, command] of [
  ['instructions', 'rules.md', 'instructions file', ['add', 'team/notes']],
  [
    'skill',
    'notes-check',
    'skill folder',
    ['skill', 'add', 'team/notes', '--host', 'codex'],
  ],
] as const) {
  test.skipIf(process.platform === 'win32')(
    `Atlas names a listed ${label} that links to itself`,
    () => {
      const { cwd, pack, descriptor } = localPack(kind, resource)
      const path = join(pack, resource)
      symlinkSync(resource, path)

      const result = run(cwd, ...command)

      expect(result.code).toBe(1)

      expect(result.stderr).toContain(
        `Cannot find the ${label} "${shownPath(path)}" listed in pack descriptor "${shownPath(descriptor)}".`,
      )

      expectNoOutput(result, 'Report this error')
    },
  )
}

test.skipIf(process.platform === 'win32')(
  'versioned skill add refuses a descriptor that links to itself',
  () => {
    const { cwd, pack, descriptor } = localPack('skill', 'notes-check')
    renameSync(descriptor, join(pack, 'descriptor-aside.json'))
    symlinkSync('1.0.0.json', descriptor)

    for (const args of [
      ['skill', 'add', 'team/notes@1.0.0', '--host', 'codex'],
      ['skill', 'add', 'team/notes', '--host', 'codex'],
      ['add', 'team/notes@1.0.0'],
    ]) {
      const result = run(cwd, ...args)

      expect(result.code).toBe(1)

      expect(result.stderr).toContain(
        `Pack descriptor "${shownPath(descriptor)}" must be a regular file.`,
      )

      expectNoOutput(result, 'Report this error')
    }
  },
)

for (const [kind, resource, label, command] of [
  ['instructions', 'rules.md', 'instructions file', ['add', 'team/notes']],
  [
    'skill',
    'notes-check',
    'skill folder',
    ['skill', 'add', 'team/notes@1.0.0', '--host', 'codex'],
  ],
] as const) {
  test.skipIf(process.platform === 'win32')(
    `Atlas names a missing ${label} through the catalog link`,
    () => {
      const { cwd, pack, descriptor } = localPack(kind, resource)
      const catalog = join(cwd, 'catalog')
      renameSync(catalog, join(cwd, 'physical-catalog'))
      symlinkSync('physical-catalog', catalog, 'dir')

      const result = run(cwd, ...command)

      expect(result.code).toBe(1)

      expect(result.stderr).toContain(
        `Cannot find the ${label} "${shownPath(join(pack, resource))}" listed in pack descriptor "${shownPath(descriptor)}".`,
      )

      expectNoOutput(result, 'Report this error')
    },
  )
}
