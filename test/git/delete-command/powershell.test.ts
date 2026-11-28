import { join } from 'node:path'
import { existsSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { deleteCommand } from '../../../src/git/index.ts'
import {
  homesSupport,
  powerShellQuoted,
  powerShellWord,
} from '../../support/index.ts'
import {
  git,
  folder,
  repository,
  pastePowerShell,
  powerShellTimeout,
} from './support.ts'

const { test, directory } = homesSupport

// Each Windows command runs in Windows PowerShell 5.1 as printed. The temp
// folder of a Windows runner has a short name, as in C:/Users/RUNNER~1,
// where git names its work tree C:/Users/runneradmin. git accepts the short
// spelling in a path, and Atlas names the work tree in the path's spelling.
test.skipIf(!git || process.platform !== 'win32')(
  'deleteCommand gives Windows commands that PowerShell runs as printed',
  () => {
    const { root, search, run, commit } = repository()
    const here = folder(root, 'skills/here')
    const there = folder(root, 'skills/there')
    const edited = folder(root, 'skills/edited')
    run('add', 'skills')
    commit()
    writeFileSync(join(edited, 'SKILL.md'), 'Edited.\n')
    const elsewhere = directory('atlas-delete-cwd-')
    const options = { root, search, platform: 'win32' as const }

    const fromRoot = deleteCommand(here, { ...options, cwd: root })

    expect(fromRoot).toEqual({
      kind: 'folder',
      command: `git rm -r ${powerShellWord(here)}`,
    })

    const fromElsewhere = deleteCommand(there, { ...options, cwd: elsewhere })

    expect(fromElsewhere).toEqual({
      kind: 'folder',
      command: `git -C ${powerShellWord(root)} rm -r ${powerShellWord(there)}`,
    })

    // git rm refuses the edited file, so the folder takes Remove-Item.
    const removed = deleteCommand(edited, { ...options, cwd: root })

    expect(removed).toEqual({
      kind: 'folder',
      command: `Remove-Item -LiteralPath ${powerShellQuoted(edited)} -Recurse -Force`,
      note: 'Git then shows its tracked files as deleted, ready to commit.',
    })

    pastePowerShell(fromRoot, root)
    pastePowerShell(fromElsewhere, elsewhere)
    pastePowerShell(removed, root)

    for (const path of [here, there, edited])
      expect(existsSync(path)).toBe(false)
  },
  powerShellTimeout,
)
