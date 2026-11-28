import { existsSync } from 'node:fs'
import { expect } from 'bun:test'
import { deleteCommand } from '../../../src/git/index.ts'
import { homesSupport } from '../../support/index.ts'
import { git, folder, shown, repository, single, paste } from './support.ts'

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

    const fill = (form: string) =>
      form
        .replace('%s', shown(path))
        .replace('%q', shown(path).replaceAll("'", "'\\''"))
        .replace('%w', shown(path).replace(/['‘’‚‛]/g, '$&$&'))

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
    ).toEqual({ kind: 'folder', command: `rm -r '${path}'` })

    run('add', '--', ':(literal)skills/a[b]/SKILL.md')
    commit()

    expect(
      deleteCommand(path, { root, cwd: root, platform: 'linux', search }),
    ).toEqual({
      kind: 'folder',
      command: `git --literal-pathspecs rm -r '${path}'`,
    })
  },
)

// git rev-parse ends its output with a newline. The work tree's own name can
// end with a space, which the printed git -C command keeps.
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

// Only the final newline of git's output goes, so a carriage return at the
// end of the work tree's name stays in the printed command.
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
