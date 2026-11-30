import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { createProject, syncProject } from '../../../src/project/index.ts'
import { terminalSymbols } from '../../../src/terminal/index.ts'
import {
  deniedError,
  guidanceSupport,
  homesSupport,
  withoutWriteAccess,
} from '../../support/index.ts'

const { fixture, homeFixture, runner, emptyProfile } = guidanceSupport
const { homeTest, test } = homesSupport
const root = process.getuid?.() === 0

// Every entry under folder with its bytes, except .atlas/.gitignore, which
// Atlas completes before it stages any file.
function tree(folder: string): Record<string, string> {
  const entries: Record<string, string> = {}

  for (const entry of readdirSync(folder, { recursive: true }) as string[]) {
    const path = join(folder, entry)
    const route = entry.replaceAll('\\', '/')

    if (route === '.atlas/.gitignore') continue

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
