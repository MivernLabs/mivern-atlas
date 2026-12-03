import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'
import { withoutAccess } from '../support/access.ts'
import { editState, unpinnedCatalog } from '../support/unpinned-catalog.ts'

const { test } = homesSupport
const { cli, expectNoOutput, fixture, run, success } = skillsSupport
const skipPermissions = process.platform === 'win32' || process.getuid?.() === 0

test('skill add names a missing local catalog with or without a version', () => {
  const { cwd } = unpinnedCatalog()
  const source = './missing-catalog'

  editState(cwd, 'atlas.json', ({ sources }) => {
    sources.team = source
  })

  for (const request of ['team/notes@1.0.0', 'team/notes']) {
    const result = run(cwd, 'skill', 'add', request, '--host', 'codex')

    expect(result.code).toBe(1)

    expect(result.stderr).toContain(
      `The configured source folder "${shownPath(join(cwd, source))}" for "team/notes" is missing.`,
    )

    expect(result.stderr).toContain('Check sources.team in atlas.json')
    expectNoOutput(result, 'An interrupted removal')
    expectNoOutput(result, 'ENOENT')
    expectNoOutput(result, 'Report this error')
  }

  for (const command of ['sync', 'doctor']) {
    const result = run(cwd, command)

    expect(result.code).toBe(1)

    expect(result.stdout + result.stderr).toContain(
      'Missing or stale lock for skill "notes-check".',
    )

    expectNoOutput(result, 'An interrupted removal')
    expectNoOutput(result, 'ENOENT')
    expectNoOutput(result, 'Report this error')
  }
})

test('sync names a missing local catalog when the pin has no cached bundle', () => {
  const { cwd, copy, notesPin } = unpinnedCatalog()

  const lock = join(cwd, 'atlas.skills.lock.json')
  const state = JSON.parse(readFileSync(lock, 'utf8'))
  state.skills['notes-check'] = notesPin
  writeFileSync(lock, JSON.stringify(state))

  renameSync(join(copy, 'catalog'), join(cwd, 'catalog-aside'))
  renameSync(join(cwd, '.atlas/skill-cache'), join(cwd, 'cache-aside'))

  const sync = run(cwd, 'sync')

  expect(sync.code).toBe(1)

  expect(sync.stderr).toContain(
    `The configured source folder "${shownPath(join(copy, 'catalog'))}" for "team/notes" is missing.`,
  )

  expectNoOutput(sync, 'ENOENT')
  expectNoOutput(sync, 'Report this error')
})

test('skill add names a missing descriptor in an existing catalog', () => {
  const { cwd, copy } = unpinnedCatalog()
  const result = run(cwd, 'skill', 'add', 'team/notes@2.0.0', '--host', 'codex')

  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    `Cannot find the descriptor "${shownPath(join(copy, 'catalog/notes/2.0.0.json'))}" for "team/notes".`,
  )

  expectNoOutput(result, 'Report this error')
})

test('skill add names a missing GitHub catalog path and commit', () => {
  const cwd = fixture()
  const ref = 'a'.repeat(40)
  const preload = join(cwd, 'github.ts')

  success(cwd, 'init')

  writeFileSync(
    join(cwd, 'atlas.json'),
    JSON.stringify({
      schema: 2,
      packs: {},
      sources: {
        team: { repo: 'acme/guidance', ref, path: 'missing-catalog' },
      },
    }),
  )

  writeFileSync(
    preload,
    `globalThis.fetch = async (input) => {
      const url = new URL(input)
      if (url.pathname === '/repos/acme/guidance') return Response.json({})
      if (url.pathname === '/repos/acme/guidance/contents/missing-catalog/notes/1.0.0.json')
        return new Response(null, { status: 404 })
      throw new Error('Unexpected GitHub request ' + url)
    }`,
  )

  const result = Bun.spawnSync(
    [
      process.execPath,
      '--preload',
      preload,
      cli,
      'skill',
      'add',
      'team/notes@1.0.0',
      '--host',
      'codex',
    ],
    {
      cwd,
      env: childEnvironment({
        GH_TOKEN: '',
        GITHUB_TOKEN: '',
        NODE_DISABLE_COLORS: '1',
      }),
    },
  )

  expect(result.exitCode).toBe(1)

  expect(result.stderr.toString()).toContain(
    `Cannot find missing-catalog/notes/1.0.0.json in acme/guidance at commit ${ref}. Check the source path and file name.`,
  )

  expect(result.stderr.toString()).not.toContain('Report this error')
})

for (const [kind, path, access] of [
  ['catalog', 'catalog', 'read and search'],
  ['pack', 'catalog/notes', 'read and search'],
  ['descriptor', 'catalog/notes/1.0.0.json', 'read'],
  ['parent', '', 'read and search'],
] as const) {
  for (const args of [
    ['skill', 'add', 'team/notes@1.0.0', '--host', 'codex'],
    ['skill', 'add', 'team/notes', '--host', 'codex'],
    ['sync'],
  ]) {
    test.skipIf(skipPermissions)(
      `${args.slice(0, 3).join(' ')} names an unreadable ${kind}`,
      () => {
        const { cwd, copy, notesPin } = unpinnedCatalog()
        const parent = join(cwd, 'catalog-parent')
        mkdirSync(parent)
        renameSync(join(copy, 'catalog'), join(parent, 'catalog'))

        editState(cwd, 'atlas.json', ({ sources }) => {
          sources.team = './catalog-parent/catalog'
        })

        const lock = join(cwd, 'atlas.skills.lock.json')
        const state = JSON.parse(readFileSync(lock, 'utf8'))

        state.skills['notes-check'] = {
          ...notesPin,
          source: 'catalog:./catalog-parent/catalog:notes/skills/notes-check',
        }

        writeFileSync(lock, JSON.stringify(state))
        renameSync(join(cwd, '.atlas/skill-cache'), join(cwd, 'cache-aside'))

        const denied = join(parent, path)
        const result = withoutAccess(denied, () => run(cwd, ...args))

        expect(result.code).toBe(1)

        expect(result.stderr).toContain(
          `Atlas cannot read ${shownPath(denied)}. Give your account ${access} access to it, then rerun the command.`,
        )

        expectNoOutput(result, 'Report this error')
        expectNoOutput(result, 'EACCES')
      },
    )
  }
}

test('skill add names a descriptor folder in place of the file', () => {
  const { cwd, copy } = unpinnedCatalog()
  const path = join(copy, 'catalog/notes/2.0.0.json')
  mkdirSync(path)
  const result = run(cwd, 'skill', 'add', 'team/notes@2.0.0', '--host', 'codex')

  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    `Pack descriptor "${shownPath(path)}" must be a regular file.`,
  )

  expectNoOutput(result, 'Report this error')
})

test('skill add explains a file in place of a configured catalog folder', () => {
  const { cwd, copy } = unpinnedCatalog()
  const folder = join(copy, 'catalog')
  renameSync(folder, join(cwd, 'catalog-aside'))
  writeFileSync(folder, '')
  const result = run(cwd, 'skill', 'add', 'team/notes@1.0.0', '--host', 'codex')

  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    `The configured source folder "${shownPath(folder)}" for "team/notes" must be a directory. Check sources.team in atlas.json.`,
  )

  expectNoOutput(result, 'Report this error')
})

test('skill add names a missing skill folder and its descriptor', () => {
  const { cwd, copy } = unpinnedCatalog()
  const folder = join(copy, 'catalog/notes/skills/notes-check')
  renameSync(folder, join(cwd, 'notes-aside'))
  const result = run(cwd, 'skill', 'add', 'team/notes@1.0.0', '--host', 'codex')

  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    `Cannot find the skill folder "${shownPath(folder)}" listed in pack descriptor "${shownPath(join(copy, 'catalog/notes/1.0.0.json'))}".`,
  )

  expectNoOutput(result, 'Report this error')
})
