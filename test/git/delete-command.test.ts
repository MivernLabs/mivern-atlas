import { dirname, join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { deleteCommand } from '../../src/git/index.ts'
import { homesSupport } from '../support/index.ts'

const { test, directory } = homesSupport

const git = Bun.which('git')

function folder(root: string, name: string) {
  const path = join(root, name)
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'SKILL.md'), 'Skill.\n')

  return path
}

const shown = (path: string) => path.replaceAll('\\', '/')

test.each([
  ['a space', 'my skill', "'%s'", "'%s'"],
  ['a quote', "it's", "'%q'", "'%w'"],
  ['typographic quotes', 'a‘b’c‚d‛e', "'%s'", "'%w'"],
  ['brackets', 'a[b]', "'%s'", "'%s'"],
  ['a leading dash', '-skill', '%s', "'%s'"],
])(
  'deleteCommand quotes a folder with %s for rm and Remove-Item',
  (_, name, posix, windows) => {
    const root = directory('atlas-delete-')
    const path = folder(root, name)
    const options = { root, search: { path: '' } }

    const fill = (form: string) =>
      form
        .replace('%s', shown(path))
        .replace('%q', shown(path).replaceAll("'", "'\\''"))
        .replace('%w', shown(path).replace(/['‘’‚‛]/g, '$&$&'))

    expect(deleteCommand(path, { ...options, platform: 'linux' })).toEqual({
      command: `rm -r ${fill(posix)}`,
    })

    expect(deleteCommand(path, { ...options, platform: 'win32' })).toEqual({
      command: `Remove-Item -LiteralPath ${fill(windows)} -Recurse`,
    })
  },
)

function repository() {
  const root = directory('atlas-delete-')
  const search = { path: dirname(git!) }

  const run = (...args: string[]) =>
    expect(Bun.spawnSync([git!, ...args], { cwd: root }).exitCode).toBe(0)

  run('init', '--quiet')

  return { root, search, run }
}

test.skipIf(!git)('deleteCommand gives git rm for a folder git tracks', () => {
  const { root, search, run } = repository()
  const path = folder(root, 'skills/review-check')
  run('add', 'skills/review-check/SKILL.md')

  expect(
    deleteCommand(path, { root, cwd: root, platform: 'linux', search }),
  ).toEqual({ command: `git rm -r ${path}` })

  const elsewhere = directory('atlas-delete-cwd-')

  expect(
    deleteCommand(path, { root, cwd: elsewhere, platform: 'linux', search }),
  ).toEqual({ command: `git -C ${root} rm -r ${path}` })

  // An untracked folder in the same work tree takes rm.
  const untracked = folder(root, 'skills/other')

  expect(
    deleteCommand(untracked, { root, cwd: root, platform: 'linux', search }),
  ).toEqual({ command: `rm -r ${untracked}` })
})

// git rm -r leaves these entries, so the folder would survive it.
test.each([
  [
    'an untracked file',
    (path: string) => writeFileSync(join(path, 'notes.md'), 'Mine.\n'),
  ],
  [
    'an ignored file',
    (path: string) => writeFileSync(join(path, 'run.log'), 'Log.\n'),
  ],
  ['an empty folder', (path: string) => mkdirSync(join(path, 'empty'))],
])('deleteCommand deletes the whole folder when it holds %s', (_, add) => {
  if (!git) return

  const { root, search, run } = repository()
  const path = folder(root, 'skills/review-check')
  writeFileSync(join(root, '.gitignore'), '*.log\n')
  run('add', '.gitignore', 'skills/review-check/SKILL.md')
  add(path)

  const note = 'Git then shows its tracked files as deleted, ready to commit.'

  expect(
    deleteCommand(path, { root, cwd: root, platform: 'linux', search }),
  ).toEqual({ command: `rm -r ${path}`, note })

  expect(
    deleteCommand(path, { root, cwd: root, platform: 'win32', search }),
  ).toEqual({
    command: `Remove-Item -LiteralPath '${shown(path)}' -Recurse`,
    note,
  })
})

// Without literal pathspecs, a[b] is a pattern that matches ab.
test.skipIf(!git)(
  'deleteCommand reads a folder name with brackets literally',
  () => {
    const { root, search, run } = repository()
    folder(root, 'skills/ab')
    run('add', 'skills/ab/SKILL.md')
    const path = folder(root, 'skills/a[b]')

    expect(
      deleteCommand(path, { root, cwd: root, platform: 'linux', search }),
    ).toEqual({ command: `rm -r '${path}'` })

    run('add', '--', ':(literal)skills/a[b]/SKILL.md')

    expect(
      deleteCommand(path, { root, cwd: root, platform: 'linux', search }),
    ).toEqual({ command: `git --literal-pathspecs rm -r '${path}'` })
  },
)
