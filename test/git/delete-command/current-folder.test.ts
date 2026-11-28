import { join } from 'node:path'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { deleteCommand } from '../../../src/git/index.ts'
import { homesSupport } from '../../support/index.ts'
import { git, folder, shown, repository, paste } from './support.ts'

const { test, directory } = homesSupport

// git rm cannot delete the folder a shell runs in, so from inside the folder
// the command first changes to the work tree.
test.skipIf(!git)(
  'deleteCommand changes to the work tree first when run from inside the folder',
  () => {
    const { root, search, run, commit } = repository()
    const path = folder(root, 'skills/review-check')
    const inner = join(path, 'docs')
    mkdirSync(inner)
    writeFileSync(join(inner, 'notes.md'), 'Notes.\n')
    run('add', 'skills/review-check')
    commit()

    for (const cwd of [path, inner]) {
      const result = deleteCommand(path, {
        root,
        cwd,
        platform: 'linux',
        search,
      })

      expect(result).toEqual({
        kind: 'folder',
        command: `cd ${root} && git rm -r ${path}`,
      })

      expect(
        deleteCommand(path, { root, cwd, platform: 'win32', search }),
      ).toEqual({
        kind: 'folder',
        command: `Set-Location -LiteralPath '${shown(root)}'; git rm -r ${shown(path)}`,
      })
    }

    paste(
      deleteCommand(path, { root, cwd: inner, platform: 'linux', search }),
      inner,
    )

    expect(existsSync(path)).toBe(false)
  },
)

// Remove-Item cannot delete the folder PowerShell runs in either.
test('deleteCommand leaves the folder first on Windows when run from inside it', () => {
  const root = directory('atlas-delete-')
  const path = folder(root, 'review-check')

  expect(
    deleteCommand(path, {
      root,
      cwd: path,
      search: { path: '' },
      platform: 'win32',
    }),
  ).toEqual({
    kind: 'folder',
    command: `Set-Location -LiteralPath '${shown(root)}'; Remove-Item -LiteralPath '${shown(path)}' -Recurse -Force`,
  })

  // rm deletes the folder a POSIX shell runs in.
  expect(
    deleteCommand(path, {
      root,
      cwd: path,
      search: { path: '' },
      platform: 'linux',
    }),
  ).toEqual({ kind: 'folder', command: `rm -r ${path}` })
})
