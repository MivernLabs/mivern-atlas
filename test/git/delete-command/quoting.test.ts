import { existsSync } from 'node:fs'
import { expect } from 'bun:test'
import { deleteCommand } from '../../../src/git/index.ts'
import { homesSupport, shellQuoted, shownPath } from '../../support/index.ts'
import { git, folder, repository, single, paste } from './support.ts'

const { test, directory } = homesSupport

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

    // A bare %s takes quotes only when the folder above needs them, as a
    // Windows temp folder with ~ in its short name does.
    const fill = (form: string) =>
      form === '%s'
        ? shellQuoted(path)
        : form
            .replace('%s', shownPath(path))
            .replace('%q', shownPath(path).replaceAll("'", "'\\''"))
            .replace('%w', shownPath(path).replace(/['‘’‚‛]/g, '$&$&'))

    expect(deleteCommand(path, { ...options, platform: 'linux' })).toEqual({
      kind: 'folder',
      command: `rm -r ${fill(posix)}`,
    })

    expect(deleteCommand(path, { ...options, platform: 'win32' })).toEqual({
      kind: 'folder',
      command: `Remove-Item -LiteralPath ${fill(windows)} -Recurse -Force`,
    })
  },
)

// Without literal pathspecs, a[b] is a pattern that matches ab.
test.skipIf(!git)(
  'deleteCommand reads a folder name with brackets literally',
  () => {
    const { root, search, run, commit } = repository()
    folder(root, 'skills/ab')
    run('add', 'skills/ab/SKILL.md')
    commit()
    const path = folder(root, 'skills/a[b]')

    expect(
      deleteCommand(path, { root, cwd: root, platform: 'linux', search }),
    ).toEqual({ kind: 'folder', command: `rm -r ${shellQuoted(path)}` })

    run('add', '--', ':(literal)skills/a[b]/SKILL.md')
    commit()

    expect(
      deleteCommand(path, { root, cwd: root, platform: 'linux', search }),
    ).toEqual({
      kind: 'folder',
      command: `git --literal-pathspecs rm -r ${shellQuoted(path)}`,
    })
  },
)

// The work tree's own name can end with a space, which the printed git -C
// command keeps.
test('deleteCommand keeps a trailing space in the work tree root', () => {
  if (!git || process.platform === 'win32') return

  const { root, search, run, commit } = repository('work tree ')
  const path = folder(root, 'skills/review-check')
  run('add', 'skills/review-check/SKILL.md')
  commit()
  const elsewhere = directory('atlas-delete-cwd-')

  const result = deleteCommand(path, {
    root,
    cwd: elsewhere,
    platform: 'linux',
    search,
  })

  expect(result).toEqual({
    kind: 'folder',
    command: `git -C '${root}' rm -r '${path}'`,
  })

  paste(result, elsewhere)
  expect(existsSync(path)).toBe(false)
})

// A carriage return at the end of the work tree's name stays in the printed
// command, quoted so that dash, the sh of Debian and Ubuntu, reads it.
test('deleteCommand keeps a carriage return in the work tree root', () => {
  if (!git || process.platform === 'win32') return

  const { root, search, run, commit } = repository('work tree\r')
  const path = folder(root, 'skills/review-check')
  run('add', 'skills/review-check/SKILL.md')
  commit()
  const elsewhere = directory('atlas-delete-cwd-')

  const result = deleteCommand(path, {
    root,
    cwd: elsewhere,
    platform: 'linux',
    search,
  })

  expect(single(result)).not.toContain('\r')
  paste(result, elsewhere)
  expect(existsSync(path)).toBe(false)
})

// No word on one line names a work tree whose name ends with a newline, so
// Atlas prints no git -C command for it. Inside the work tree, git rm needs
// no work tree, and the note stays the one Git's state gives.
test('deleteCommand prints no git -C command for a work tree whose name ends with a newline', () => {
  if (!git || process.platform === 'win32') return

  const { root, search, run, commit } = repository('work tree\n')
  const path = folder(root, 'skills/review-check')
  run('add', 'skills/review-check/SKILL.md')
  commit()
  const elsewhere = directory('atlas-delete-cwd-')
  const options = { root, platform: 'linux' as const, search }

  expect(deleteCommand(path, { ...options, cwd: elsewhere })).toEqual({
    kind: 'unprintable',
  })

  const inside = deleteCommand(path, { ...options, cwd: root })
  expect(single(inside)).toStartWith('git rm -r ')
  paste(inside, root)
  expect(existsSync(path)).toBe(false)
})
