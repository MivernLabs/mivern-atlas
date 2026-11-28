import { dirname, join } from 'node:path'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { deleteCommand } from '../../../src/git/index.ts'
import { homesSupport } from '../../support/index.ts'
import { git, folder, shown, repository, paste } from './support.ts'

const { test, directory } = homesSupport

// Windows PowerShell 5.1 can follow a link inside a folder that Remove-Item
// deletes with -Recurse, so a folder with links gets the commands that
// delete each link and no recursive command.
test('deleteCommand deletes the links in a folder first on Windows', () => {
  const root = directory('atlas-delete-')
  const path = folder(root, "O'Brien's skill")
  const target = folder(root, 'elsewhere')
  symlinkSync(target, join(path, 'linked'), 'dir')
  mkdirSync(join(path, 'nested'))
  symlinkSync(target, join(path, 'nested', "it's linked"), 'dir')
  const options = { root, search: { path: '' } }
  const result = deleteCommand(path, { ...options, platform: 'win32' })
  const powerShell = (link: string) => shown(link).replaceAll("'", "''")

  expect(result.kind).toBe('links')

  expect(result.kind === 'links' && result.commands.toSorted()).toEqual(
    [
      `(Get-Item -LiteralPath '${powerShell(join(path, 'linked'))}' -Force).Delete()`,
      `(Get-Item -LiteralPath '${powerShell(join(path, 'nested', "it's linked"))}' -Force).Delete()`,
    ].toSorted(),
  )

  expect(deleteCommand(path, { ...options, platform: 'linux' })).toEqual({
    kind: 'folder',
    command: `rm -r '${path.replaceAll("'", "'\\''")}'`,
  })
})

// A link at the folder's path leads to a folder of the user's. The printed
// command deletes the link only, so pasting it keeps that folder.
test('deleteCommand deletes only the link when the folder is a link', () => {
  const root = directory('atlas-delete-')
  const target = folder(root, 'mine')
  const path = join(root, 'skills/review-check')
  mkdirSync(dirname(path))
  symlinkSync(target, path, 'dir')
  const options = { root, search: { path: '' } }

  expect(deleteCommand(path, { ...options, platform: 'linux' })).toEqual({
    kind: 'link',
    command: `rm ${path}`,
  })

  expect(deleteCommand(path, { ...options, platform: 'win32' })).toEqual({
    kind: 'link',
    command: `(Get-Item -LiteralPath '${shown(path)}' -Force).Delete()`,
  })

  if (process.platform === 'win32') return

  paste(`rm ${path}`, root)
  expect(existsSync(path)).toBe(false)
  expect(existsSync(join(target, 'SKILL.md'))).toBe(true)
})

// A search that stops before it reads every entry cannot rule out a link,
// so Atlas gives no command on Windows.
test('deleteCommand gives no command for a folder too large to search on Windows', () => {
  const root = directory('atlas-delete-')
  const path = folder(root, 'review-check')
  const nested = join(path, 'nested')
  mkdirSync(nested)
  symlinkSync(folder(root, 'elsewhere'), join(nested, 'linked'), 'dir')
  for (let index = 0; index < 100_000; index++)
    writeFileSync(join(path, `file-${index}`), '')

  expect(
    deleteCommand(path, { root, search: { path: '' }, platform: 'win32' }),
  ).toEqual({ kind: 'unsearched' })
}, 60_000)

// A folder Atlas cannot read may hold a link, so the search counts as
// incomplete and Windows gets no command.
test('deleteCommand gives no command on Windows for a folder with an unreadable folder', () => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return

  const root = directory('atlas-delete-')
  const path = folder(root, 'review-check')
  const locked = join(path, 'locked')
  mkdirSync(locked)
  symlinkSync(folder(root, 'elsewhere'), join(locked, 'linked'), 'dir')
  chmodSync(locked, 0o000)

  try {
    expect(
      deleteCommand(path, { root, search: { path: '' }, platform: 'win32' }),
    ).toEqual({ kind: 'unsearched' })
  } finally {
    chmodSync(locked, 0o700)
  }
})

// git rm -r deletes a tracked link's entry and not its target, so a folder
// that Git tracks whole keeps git rm on Windows. Atlas still searches the
// folder for links first, so a search that stops early gives no command.
test.skipIf(!git)(
  'deleteCommand searches a tracked folder for links before git rm on Windows',
  () => {
    const { root, search, run, commit } = repository()
    const path = folder(root, 'skills/review-check')
    mkdirSync(join(path, 'nested'))
    symlinkSync(folder(root, 'outside'), join(path, 'nested/linked'), 'dir')
    run('add', 'skills/review-check')
    commit()

    const options = { root, cwd: root, platform: 'win32' as const, search }

    expect(deleteCommand(path, options)).toEqual({
      kind: 'folder',
      command: `git rm -r ${shown(path)}`,
    })

    expect(deleteCommand(path, { ...options, limit: 1 })).toEqual({
      kind: 'unsearched',
    })
  },
)
