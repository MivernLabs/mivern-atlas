import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'
import { withoutAccess } from '../support/access.ts'
import { editState, unpinnedCatalog } from '../support/unpinned-catalog.ts'

const { test } = homesSupport
const { expectNoOutput, run } = skillsSupport
const skipPermissions = process.platform === 'win32' || process.getuid?.() === 0

function lockedLocalCatalog() {
  const { cwd, copy, notesPin } = unpinnedCatalog()
  const catalog = join(cwd, 'catalog')
  renameSync(join(copy, 'catalog'), catalog)

  editState(cwd, 'atlas.json', ({ sources }) => {
    sources.team = './catalog'
  })

  const lock = join(cwd, 'atlas.skills.lock.json')
  const state = JSON.parse(readFileSync(lock, 'utf8'))

  state.skills['notes-check'] = {
    ...notesPin,
    source: 'catalog:./catalog:notes/skills/notes-check',
  }

  writeFileSync(lock, JSON.stringify(state))

  renameSync(
    join(cwd, '.agents/skills/notes-check'),
    join(cwd, 'notes-copy-aside'),
  )

  renameSync(join(cwd, '.atlas/skill-cache'), join(cwd, 'cache-aside'))

  return { cwd, catalog }
}

test.skipIf(skipPermissions)(
  'a search-only catalog at mode 311 supports skill add and uncached sync',
  () => {
    const { cwd, catalog } = lockedLocalCatalog()
    chmodSync(catalog, 0o311)

    try {
      for (const args of [
        ['sync'],
        ['skill', 'add', 'team/notes@1.0.0', '--host', 'codex'],
        ['skill', 'add', 'team/notes', '--host', 'codex'],
      ]) {
        const result = run(cwd, ...args)
        expect(result).toEqual(expect.objectContaining({ code: 0 }))
      }
    } finally {
      chmodSync(catalog, 0o755)
    }
  },
)

test('a regular file at the pack path gets the missing pack directory diagnostic', () => {
  const { cwd, catalog } = lockedLocalCatalog()
  const pack = join(catalog, 'notes')
  renameSync(pack, join(cwd, 'pack-aside'))
  writeFileSync(pack, '', { mode: 0o644 })

  const advice =
    'Check sources.team ("./catalog") in atlas.json and ensure it contains a "notes" directory.'

  for (const args of [
    ['skill', 'add', 'team/notes@1.0.0', '--host', 'codex'],
    ['skill', 'add', 'team/notes', '--host', 'codex'],
    ['sync'],
  ]) {
    const result = run(cwd, ...args)

    expect(result.code).toBe(1)

    expect(result.stderr).toContain(
      'Cannot find a directory for local pack "team/notes".',
    )

    expect(result.stderr).toContain(advice)
    expectNoOutput(result, 'Report this error')
    expectNoOutput(result, 'Give your account')
  }
})

test('pack and skill add quote the same absolute descriptor path for a folder link', () => {
  const { cwd, catalog } = lockedLocalCatalog()
  const pack = join(catalog, 'notes')
  const descriptor = join(pack, '2.0.0.json')
  mkdirSync(join(pack, 'descriptor-folder'))
  symlinkSync('descriptor-folder', descriptor, 'dir')

  for (const args of [
    ['add', 'team/notes@2.0.0'],
    ['skill', 'add', 'team/notes@2.0.0', '--host', 'codex'],
  ]) {
    const result = run(cwd, ...args)

    expect(result.code).toBe(1)

    expect(result.stderr).toContain(
      `Pack descriptor "${shownPath(descriptor)}" must be a regular file.`,
    )

    expectNoOutput(result, 'Report this error')
  }
})

for (const [file, access] of [
  ['SKILL.md', 'read'],
  ['scripts', 'read and search'],
] as const) {
  for (const args of [
    ['skill', 'add', 'team/notes@1.0.0', '--host', 'codex'],
    ['sync'],
  ]) {
    test.skipIf(skipPermissions)(
      `${args.slice(0, 3).join(' ')} names an unreadable skill resource ${file}`,
      () => {
        const { cwd, catalog } = lockedLocalCatalog()
        const path = join(catalog, 'notes/skills/notes-check', file)

        if (file === 'scripts') mkdirSync(path)

        expectCatalogReadFailure(
          withoutAccess(path, () => run(cwd, ...args)),
          path,
          access,
        )
      },
    )
  }
}

test.skipIf(skipPermissions)(
  'versionless skill add names an unreadable instructions resource',
  () => {
    const { cwd, catalog } = lockedLocalCatalog()
    const descriptorPath = join(catalog, 'notes/1.0.0.json')
    const descriptor = JSON.parse(readFileSync(descriptorPath, 'utf8'))
    descriptor.resources.push({ kind: 'instructions', path: 'instructions.md' })
    writeFileSync(descriptorPath, JSON.stringify(descriptor))
    const path = join(catalog, 'notes/instructions.md')
    writeFileSync(path, 'Read these instructions.')

    const result = withoutAccess(path, () =>
      run(cwd, 'skill', 'add', 'team/notes', '--host', 'codex'),
    )

    expectCatalogReadFailure(result, path, 'read')
  },
)

test.skipIf(skipPermissions)(
  'atlas add names an unreadable Markdown pack file',
  () => {
    const { cwd, catalog } = lockedLocalCatalog()
    mkdirSync(join(catalog, 'plain'))
    const path = join(catalog, 'plain/1.0.0.md')
    writeFileSync(path, '# Plain guidance')

    const result = withoutAccess(path, () => run(cwd, 'add', 'team/plain'))

    expectCatalogReadFailure(result, path, 'read')
  },
)

test.skipIf(skipPermissions)(
  'atlas add names the folder that blocks a direct descriptor path',
  () => {
    const { cwd, catalog } = lockedLocalCatalog()
    const folder = join(catalog, 'notes')

    const result = withoutAccess(folder, () =>
      run(cwd, 'add', './catalog/notes/1.0.0.json'),
    )

    expectCatalogReadFailure(result, folder, 'read and search')
  },
)

test.skipIf(skipPermissions)(
  'skill add names a search-only skill folder it cannot list',
  () => {
    const { cwd, catalog } = lockedLocalCatalog()
    const path = join(catalog, 'notes/skills/notes-check')
    const { mode } = statSync(path)
    chmodSync(path, 0o111)

    try {
      const result = run(
        cwd,
        'skill',
        'add',
        'team/notes@1.0.0',
        '--host',
        'codex',
      )

      expectCatalogReadFailure(result, path, 'read and search')
    } finally {
      chmodSync(path, mode & 0o7777)
    }
  },
)

function expectCatalogReadFailure(
  result: ReturnType<typeof run>,
  path: string,
  access: 'read' | 'read and search',
) {
  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    `Atlas cannot read ${shownPath(path)}. Give your account ${access} access to it, then rerun the command.`,
  )

  expectNoOutput(result, 'Report this error')
  expectNoOutput(result, 'EACCES')
}
