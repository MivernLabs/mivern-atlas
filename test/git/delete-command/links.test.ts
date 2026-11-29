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
import {
  homesSupport,
  powerShellQuoted,
  powerShellWord,
  shellQuoted,
} from '../../support/index.ts'
import {
  git,
  folder,
  repository,
  paste,
  pastePowerShell,
  powerShellTimeout,
} from './support.ts'

const { test, directory } = homesSupport

// Windows PowerShell 5.1 can follow a link inside a folder that Remove-Item
// deletes with -Recurse, so a folder with links gets the commands that
// delete each link and no recursive command.
test(
  'deleteCommand deletes the links in a folder first on Windows',
  () => {
    const root = directory('atlas-delete-')
    const path = folder(root, "O'Brien's skill")
    const target = folder(root, 'elsewhere')
    symlinkSync(target, join(path, 'linked'), 'dir')
    mkdirSync(join(path, 'nested'))
    symlinkSync(target, join(path, 'nested', "it's linked"), 'dir')
    const options = { root, search: { path: '' } }
    const result = deleteCommand(path, { ...options, platform: 'win32' })
    const links = [join(path, 'linked'), join(path, 'nested', "it's linked")]

    expect(result.kind).toBe('links')

    expect(result.kind === 'links' && result.commands.toSorted()).toEqual(
      links
        .map(
          (link) =>
            `(Get-Item -LiteralPath ${powerShellQuoted(link)} -Force).Delete()`,
        )
        .toSorted(),
    )

    expect(deleteCommand(path, { ...options, platform: 'linux' })).toEqual({
      kind: 'folder',
      command: `rm -r ${shellQuoted(path)}`,
    })

    if (process.platform !== 'win32' || result.kind !== 'links') return

    // Each command deletes its link and keeps the folder the link leads to.
    for (const command of result.commands) pastePowerShell(command, root)

    for (const link of links) expect(existsSync(link)).toBe(false)
    expect(existsSync(join(target, 'SKILL.md'))).toBe(true)

    expect(deleteCommand(path, { ...options, platform: 'win32' })).toEqual({
      kind: 'folder',
      command: `Remove-Item -LiteralPath ${powerShellQuoted(path)} -Recurse -Force`,
    })
  },
  powerShellTimeout,
)

// A link at the folder's path leads to a folder of the user's. The printed
// command deletes the link only, so pasting it keeps that folder.
test(
  'deleteCommand deletes only the link when the folder is a link',
  () => {
    const root = directory('atlas-delete-')
    const target = folder(root, 'mine')
    const path = join(root, 'skills/review-check')
    mkdirSync(dirname(path))
    symlinkSync(target, path, 'dir')
    const options = { root, search: { path: '' } }

    expect(deleteCommand(path, { ...options, platform: 'linux' })).toEqual({
      kind: 'link',
      command: `rm ${shellQuoted(path)}`,
    })

    expect(deleteCommand(path, { ...options, platform: 'win32' })).toEqual({
      kind: 'link',
      command: `(Get-Item -LiteralPath ${powerShellQuoted(path)} -Force).Delete()`,
    })

    if (process.platform === 'win32')
      pastePowerShell(
        deleteCommand(path, { ...options, platform: 'win32' }),
        root,
      )
    else paste(`rm ${path}`, root)

    expect(existsSync(path)).toBe(false)
    expect(existsSync(join(target, 'SKILL.md'))).toBe(true)
  },
  powerShellTimeout,
)

// A search that stops before it reads every entry cannot rule out a link,
// so Atlas gives no command on Windows.
test('deleteCommand gives no command for a folder too large to search on Windows', () => {
  const root = directory('atlas-delete-')
  const path = folder(root, 'review-check')
  const nested = join(path, 'nested')
  mkdirSync(nested)
  symlinkSync(folder(root, 'elsewhere'), join(nested, 'linked'), 'dir')
  for (let index = 0; index < 20; index++)
    writeFileSync(join(path, `file-${index}`), '')

  // The search reads the top folder whole, then stops before nested. Atlas
  // searches 100,000 entries, which takes minutes to create on Windows.
  const options = { root, search: { path: '' }, platform: 'win32' as const }

  expect(deleteCommand(path, { ...options, limit: 10 })).toEqual({
    kind: 'unsearched',
  })

  expect(deleteCommand(path, { ...options, limit: 100 }).kind).toBe('links')
})

// A regular file holds no links, so Windows gets Remove-Item for it without
// a search, as for a file in place of a staging folder.
test('deleteCommand gives Remove-Item on Windows for a regular file', () => {
  const root = directory('atlas-delete-')
  const path = join(root, 'review-check')
  writeFileSync(path, 'A file.\n')

  expect(
    deleteCommand(path, { root, search: { path: '' }, platform: 'win32' }),
  ).toEqual({
    kind: 'folder',
    command: `Remove-Item -LiteralPath ${powerShellQuoted(path)} -Recurse -Force`,
  })
})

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
// that Git tracks whole keeps git rm on Windows. Atlas does not search such
// a folder for links, so a folder with more entries than the search reads
// still gets git rm.
test.skipIf(!git)(
  'deleteCommand gives git rm for a tracked folder on Windows without a link search',
  () => {
    const { root, search, run, commit } = repository()
    const path = folder(root, 'skills/review-check')
    mkdirSync(join(path, 'nested'))
    symlinkSync(folder(root, 'outside'), join(path, 'nested/linked'), 'dir')
    run('add', 'skills/review-check')
    commit()

    const options = { root, cwd: root, platform: 'win32' as const, search }

    const result = deleteCommand(path, options)

    expect(result).toEqual({
      kind: 'folder',
      command: `git rm -r ${powerShellWord(path)}`,
    })

    expect(deleteCommand(path, { ...options, limit: 1 })).toEqual(result)

    if (process.platform !== 'win32') return

    // git rm deletes the link and keeps the folder it leads to.
    pastePowerShell(result, root)
    expect(existsSync(path)).toBe(false)
    expect(existsSync(join(root, 'outside/SKILL.md'))).toBe(true)
  },
  powerShellTimeout,
)
