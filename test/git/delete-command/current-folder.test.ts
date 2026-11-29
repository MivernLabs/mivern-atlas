import { join } from 'node:path'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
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
        command: `cd ${shellQuoted(root)} && git rm -r ${shellQuoted(path)}`,
      })

      expect(
        deleteCommand(path, { root, cwd, platform: 'win32', search }),
      ).toEqual({
        kind: 'folder',
        command: `Set-Location -LiteralPath ${powerShellQuoted(root)}; git rm -r ${powerShellWord(path)}`,
      })
    }

    // The shell runs in a folder that the command deletes.
    if (process.platform === 'win32')
      pastePowerShell(
        deleteCommand(path, { root, cwd: inner, platform: 'win32', search }),
        inner,
      )
    else
      paste(
        deleteCommand(path, { root, cwd: inner, platform: 'linux', search }),
        inner,
      )

    expect(existsSync(path)).toBe(false)
  },
  powerShellTimeout,
)

// Remove-Item cannot delete the folder PowerShell runs in either.
test(
  'deleteCommand leaves the folder first on Windows when run from inside it',
  () => {
    const root = directory('atlas-delete-')
    const path = folder(root, 'review-check')

    const result = deleteCommand(path, {
      root,
      cwd: path,
      search: { path: '' },
      platform: 'win32',
    })

    expect(result).toEqual({
      kind: 'folder',
      command: `Set-Location -LiteralPath ${powerShellQuoted(root)}; Remove-Item -LiteralPath ${powerShellQuoted(path)} -Recurse -Force`,
    })

    // rm deletes the folder a POSIX shell runs in.
    expect(
      deleteCommand(path, {
        root,
        cwd: path,
        search: { path: '' },
        platform: 'linux',
      }),
    ).toEqual({ kind: 'folder', command: `rm -r ${shellQuoted(path)}` })

    if (process.platform !== 'win32') return

    pastePowerShell(result, path)
    expect(existsSync(path)).toBe(false)
  },
  powerShellTimeout,
)
