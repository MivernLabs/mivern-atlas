import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  createProject,
  removePack,
  syncProject,
} from '../../../src/project/index.ts'
import { readLock } from '../../../src/project/lockfile.ts'
import { writePlan } from '../../../src/project/write-plan.ts'
import { ProtectedSkillPaths } from '../../../src/skills/protected-paths.ts'
import { terminalSymbols } from '../../../src/terminal/index.ts'
import {
  deniedError,
  guidanceSupport,
  homesSupport,
  shownPath,
  withoutWriteAccess,
} from '../../support/index.ts'

const { fixture, homeFixture, runner, emptyProfile } = guidanceSupport
const { homeTest, test } = homesSupport
const root = process.getuid?.() === 0

// Every entry under folder with its bytes.
function tree(folder: string): Record<string, string> {
  const entries: Record<string, string> = {}

  for (const entry of readdirSync(folder, { recursive: true }) as string[]) {
    const path = join(folder, entry)
    const route = entry.replaceAll('\\', '/')

    entries[route] = statSync(path).isDirectory()
      ? 'folder'
      : readFileSync(path).toString('base64')
  }

  return entries
}

test.skipIf(root)(
  'a scope folder that refuses writes stops the add before it changes a file',
  () => {
    const cwd = fixture()
    const run = runner(cwd)
    expect(run('init').code).toBe(0)
    const web = join(cwd, 'web')
    mkdirSync(web)
    const before = tree(cwd)
    const agents = statSync(join(cwd, 'AGENTS.md'))

    const added = withoutWriteAccess(web, () =>
      run('add', 'react', '--path', 'web'),
    )

    expect(added.code).toBe(1)

    expect(added.stderr).toContain(
      `Atlas cannot write to web.\n  The system refused the write with ${deniedError.code}.\n  ${terminalSymbols().next} Give your user write access to web, then rerun the command.`,
    )

    expect(added.stderr).not.toContain('Report this error')
    expect(tree(cwd)).toEqual(before)

    // A rename changes the change time, so this shows that Atlas never
    // published root AGENTS.md and put it back. Windows keeps no such time.
    if (process.platform !== 'win32')
      expect(statSync(join(cwd, 'AGENTS.md')).ctimeMs).toBe(agents.ctimeMs)

    expect(run('add', 'react', '--path', 'web').code).toBe(0)
    expect(existsSync(join(web, 'AGENTS.md'))).toBe(true)
  },
)

homeTest.each([
  [
    'an injected error',
    () => new Error('Injected failure.'),
    'Injected failure.',
  ],
  [
    'a refused write',
    () =>
      Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }),
    'The system refused the change with EACCES. Atlas put back the files it had already changed.',
  ],
] as const)(
  'a failure at the second of three guides puts back the first after %s',
  async (_, failure, message) => {
    const cwd = fixture()
    const home = homeFixture()
    emptyProfile(home, ['claude', 'codex'])
    for (const folder of ['.claude', '.codex']) mkdirSync(join(home, folder))
    const first = join(home, '.codex/AGENTS.md')
    const second = join(home, '.claude/CLAUDE.md')
    writeFileSync(first, '# My Codex guide\n')
    const before = tree(home)
    const published: string[] = []

    const project = createProject(cwd, 'user', home, (path) => {
      published.push(path)

      if (path === second) throw failure()
    })

    await expect(syncProject(project)).rejects.toThrow(message)
    expect(published).toEqual([first, second])
    expect(tree(home)).toEqual(before)
  },
)

test('a failure after a CRLF guide was published puts back its bytes', async () => {
  const cwd = fixture()
  const authored = '# Authored\r\n\r\nKeep these CRLF lines.\r\n'
  mkdirSync(join(cwd, '.atlas'))
  mkdirSync(join(cwd, 'frontend'))
  writeFileSync(join(cwd, 'AGENTS.md'), authored)

  writeFileSync(
    join(cwd, 'atlas.json'),
    '{"schema":1,"packs":{},"scopes":{"frontend":{"packs":{}}}}\n',
  )

  const before = tree(cwd)
  const scoped = join(cwd, 'frontend/AGENTS.md')
  const published: string[] = []

  const project = createProject(cwd, 'project', undefined, (path) => {
    published.push(path)

    if (path === scoped) throw new Error('Injected failure.')
  })

  await expect(syncProject(project)).rejects.toThrow('Injected failure.')
  expect(published.indexOf(join(cwd, 'AGENTS.md'))).toBe(0)
  expect(published.at(-1)).toBe(scoped)
  expect(tree(cwd)).toEqual(before)
  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toBe(authored)
})

test.skipIf(root || process.platform === 'win32')(
  'a denied state read during publish leaves the project tree unchanged',
  async () => {
    const cwd = fixture()
    const home = homeFixture()
    const run = runner(cwd, { HOME: home, USERPROFILE: home })
    expect(run('init').code).toBe(0)
    mkdirSync(join(cwd, 'web'))
    expect(run('add', 'core', '--path', 'web').code).toBe(0)

    const agents = join(cwd, 'AGENTS.md')
    const scoped = join(cwd, 'web/AGENTS.md')
    const receipts = join(cwd, '.atlas/scope-installs.json')
    appendFileSync(join(cwd, '.atlas/rules/project.md'), '\nNew guidance.\n')
    mkdirSync(join(cwd, '.atlas/scopes/web'), { recursive: true })
    writeFileSync(join(cwd, '.atlas/scopes/web/local.md'), 'New scope rules.\n')
    appendFileSync(join(cwd, 'atlas.lock.json'), '\n')
    writeFileSync(join(cwd, '.atlas/.gitignore'), '# Local ignores\n')
    const before = tree(cwd)
    const originalMode = statSync(receipts).mode & 0o7777

    const project = createProject(cwd, 'project', undefined, (path) => {
      if (path !== scoped) return

      expect(readFileSync(agents).toString('base64')).not.toBe(
        before['AGENTS.md'],
      )

      chmodSync(receipts, 0)
    })

    try {
      await expect(syncProject(project)).rejects.toThrow(
        `Atlas cannot read ${shownPath(receipts)}. Give your account read access to it, then rerun the command.`,
      )
    } finally {
      chmodSync(receipts, originalMode)
    }

    expect(tree(cwd)).toEqual(before)
  },
)

for (const name of ['atlas.json', 'atlas.lock.json', '.atlas/atlas.json']) {
  test.skipIf(root || process.platform === 'win32')(
    `sync stops when ${name} loses read access after staging`,
    async () => {
      const cwd = fixture()
      mkdirSync(join(cwd, '.atlas'))
      writeFileSync(join(cwd, 'atlas.json'), '{"schema":1,"packs":{}}\n')
      writeFileSync(join(cwd, 'atlas.lock.json'), '{"schema":1,"packs":{}}\n')
      const path = join(cwd, name)

      if (name === '.atlas/atlas.json')
        renameSync(join(cwd, 'atlas.json'), path)

      const mode = statSync(path).mode & 0o7777
      const before = tree(cwd)

      const project = createProject(cwd, 'project', undefined, () => {
        chmodSync(path, 0)
      })

      try {
        await expect(syncProject(project)).rejects.toThrow(
          `Atlas cannot read ${shownPath(path)}. Give your account read access to it, then rerun the command.`,
        )
      } finally {
        chmodSync(path, mode)
      }

      expect(tree(cwd)).toEqual(before)
    },
  )
}

test('an ignore edit after planning stops publish before any guidance rename', () => {
  const cwd = fixture()
  const context = createProject(cwd)
  mkdirSync(context.directory)
  const ignore = join(context.directory, '.gitignore')

  const plan = writePlan(
    context,
    { path: context.manifest, label: 'atlas.json' },
    { schema: 1, packs: {} },
    { packs: {} },
    { skillPaths: new ProtectedSkillPaths([], []) },
  )

  writeFileSync(ignore, '# Local edit\n')
  const before = tree(cwd)
  const renamed: string[] = []

  expect(() => plan.apply((path) => renamed.push(path))).toThrow(
    '.gitignore changed during sync. Rerun the command.',
  )

  expect(renamed).toEqual([])
  expect(tree(cwd)).toEqual(before)
})

test.each([
  ['an absent ignore file', undefined],
  ['a user-edited ignore file', '# Local ignores\r\n/private'],
] as const)(
  'a failed cache retirement restores guidance and %s',
  async (_, originalIgnore) => {
    const cwd = fixture()
    const pack = join(cwd, 'catalog/example')
    mkdirSync(pack, { recursive: true })
    writeFileSync(join(pack, '1.0.0.md'), '# Example to remove\n')
    const run = runner(cwd)
    expect(run('init').code).toBe(0)
    expect(run('source', 'add', 'team', './catalog').code).toBe(0)
    expect(run('add', 'team/example').code).toBe(0)

    const ignore = join(cwd, '.atlas/.gitignore')

    if (originalIgnore === undefined) rmSync(ignore)
    else writeFileSync(ignore, originalIgnore)

    const pin = readLock(createProject(cwd))?.packs['team/example']

    if (!pin) throw new Error('Expected a pinned pack.')

    const cache = join(cwd, '.atlas/cache', `${pin.sha256}.md`)
    const before = tree(cwd)

    const project = createProject(cwd, 'project', undefined, () => {
      const replacement = join(cwd, '.atlas/cache/replacement')
      writeFileSync(replacement, readFileSync(cache))
      renameSync(replacement, cache)
    })

    await expect(removePack(project, 'team/example')).rejects.toThrow(
      'changed during removal. Rerun the command.',
    )

    expect(tree(cwd)).toEqual(before)
  },
)
