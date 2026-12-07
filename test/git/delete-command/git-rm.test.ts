import { dirname, join } from 'node:path'
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { childEnvironment } from '../../support/child-environment.ts'
import { folderCase } from '../../../src/files/index.ts'
import { deleteCommand } from '../../../src/git/index.ts'
import {
  folderDeleteCommand,
  homesSupport,
  powerShellQuoted,
  shellQuoted,
} from '../../support/index.ts'
import { git, folder, repository, paste } from './support.ts'

const { test, directory } = homesSupport

test.skipIf(!git)('deleteCommand gives git rm for a folder git tracks', () => {
  const { root, search, run, commit } = repository()
  const path = folder(root, 'skills/review-check')
  run('add', 'skills/review-check/SKILL.md')
  commit()

  expect(
    deleteCommand(path, { root, cwd: root, platform: 'linux', search }),
  ).toEqual({ kind: 'folder', command: `git rm -r ${shellQuoted(path)}` })

  const elsewhere = directory('atlas-delete-cwd-')

  expect(
    deleteCommand(path, { root, cwd: elsewhere, platform: 'linux', search }),
  ).toEqual({
    kind: 'folder',
    command: `git -C ${shellQuoted(root)} rm -r ${shellQuoted(path)}`,
  })

  // An untracked folder in the same work tree takes rm.
  const untracked = folder(root, 'skills/other')

  expect(
    deleteCommand(untracked, { root, cwd: root, platform: 'linux', search }),
  ).toEqual({ kind: 'folder', command: `rm -r ${shellQuoted(untracked)}` })
})

const caseProbe = directory('atlas-delete-case-')
writeFileSync(join(caseProbe, 'probe'), '')
const foldsCase = folderCase(caseProbe)?.folds === true

test.skipIf(!git || !foldsCase)(
  'deleteCommand keeps the Git note after a case-only rename',
  () => {
    const { root, search, run, commit } = repository()
    const path = folder(root, 'skills/review-check')
    run('config', 'core.ignorecase', 'true')
    run('add', 'skills/review-check/SKILL.md')
    commit()

    const renamed = join(root, 'skills/Review-Check')
    renameSync(path, renamed)

    expect(deleteCommand(path, { root, cwd: root, search })).toEqual({
      kind: 'folder',
      command: folderDeleteCommand(renamed),
      note: 'Git then shows its tracked files as deleted, ready to commit.',
    })
  },
)

test.skipIf(!git || foldsCase)(
  'deleteCommand gives no Git note for an untracked folder with a case variant in the index',
  () => {
    const { root, search, run, commit } = repository()
    folder(root, 'skills/review-check')
    run('add', 'skills/review-check/SKILL.md')
    commit()
    const untracked = folder(root, 'skills/Review-Check')

    expect(deleteCommand(untracked, { root, cwd: root, search })).toEqual({
      kind: 'folder',
      command: folderDeleteCommand(untracked),
    })
  },
)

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

  const { root, search, run, commit } = repository()
  const path = folder(root, 'skills/review-check')
  writeFileSync(join(root, '.gitignore'), '*.log\n')
  run('add', '.gitignore', 'skills/review-check/SKILL.md')
  commit()
  add(path)

  const note = 'Git then shows its tracked files as deleted, ready to commit.'

  expect(
    deleteCommand(path, { root, cwd: root, platform: 'linux', search }),
  ).toEqual({ kind: 'folder', command: `rm -r ${shellQuoted(path)}`, note })

  expect(
    deleteCommand(path, { root, cwd: root, platform: 'win32', search }),
  ).toEqual({
    kind: 'folder',
    command: `Remove-Item -LiteralPath ${powerShellQuoted(path)} -Recurse -Force`,
    note,
  })
})

// git rm -r refuses a file whose content differs from the last commit, so
// such a folder takes rm, and the printed command deletes it.
test.each([
  ['an edited file', false],
  ['a staged change', true],
  ['a file never committed', undefined],
])('deleteCommand gives rm for a tracked folder with %s', (_, stage) => {
  if (!git || process.platform === 'win32') return

  const { root, search, run, commit } = repository()
  const path = folder(root, 'skills/review-check')
  run('add', 'skills/review-check/SKILL.md')

  if (stage !== undefined) {
    commit()
    writeFileSync(join(path, 'SKILL.md'), 'Edited.\n')

    if (stage) run('add', 'skills/review-check/SKILL.md')
  }

  const result = deleteCommand(path, {
    root,
    cwd: root,
    platform: 'linux',
    search,
  })

  expect(result).toEqual({
    kind: 'folder',
    command: `rm -r ${shellQuoted(path)}`,
    note: 'Git then shows its tracked files as deleted, ready to commit.',
  })

  paste(result, root)
  expect(existsSync(path)).toBe(false)
})

// A repository nested in the work tree, such as a project inside a home
// that a dotfiles repository tracks, is not the work tree git -C must name.
test('deleteCommand names the work tree from a nested repository', () => {
  if (!git || process.platform === 'win32') return

  const { root, search, run, commit } = repository()
  const path = folder(root, '.agents/skills/review-check')
  run('add', '.agents/skills/review-check/SKILL.md')
  commit()
  const nested = join(root, 'project')
  mkdirSync(nested)

  expect(
    Bun.spawnSync([git, 'init', '--quiet'], {
      env: childEnvironment({}),
      cwd: nested,
    }).exitCode,
  ).toBe(0)

  const result = deleteCommand(path, {
    root,
    cwd: nested,
    platform: 'linux',
    search,
  })

  expect(result).toEqual({
    kind: 'folder',
    command: `git -C ${shellQuoted(root)} rm -r ${shellQuoted(path)}`,
  })

  paste(result, nested)
  expect(existsSync(path)).toBe(false)
})

// git rm -r removes a submodule's gitlink but keeps its folder, so a folder
// that holds one takes rm.
test('deleteCommand gives rm for a folder that holds a submodule', () => {
  if (!git || process.platform === 'win32') return

  const donor = repository()
  folder(donor.root, 'data')
  donor.run('add', '.')
  donor.commit()
  const { root, search, run, commit } = repository()
  const path = folder(root, 'skills/review-check')

  run(
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    '--quiet',
    donor.root,
    'skills/review-check/reference',
  )

  run('add', '.')
  commit()

  const result = deleteCommand(path, {
    root,
    cwd: root,
    platform: 'linux',
    search,
  })

  expect(result).toEqual({
    kind: 'folder',
    command: `rm -r ${shellQuoted(path)}`,
    note: 'Git then shows its tracked files as deleted, ready to commit.',
  })

  paste(result, root)
  expect(existsSync(path)).toBe(false)
})

// git rm -r leaves a repository nested inside a tracked folder, and Git
// lists it in no ls-files output, so Atlas looks for a .git entry in each
// folder that holds a tracked file. Such a folder takes rm.
test('deleteCommand gives rm for a tracked folder that holds a nested repository', () => {
  if (!git || process.platform === 'win32') return

  const { root, search, run, commit } = repository()
  const path = folder(root, 'skills/review-check')
  folder(path, 'reference')
  run('add', '.')
  commit()

  expect(
    Bun.spawnSync([git, 'init', '--quiet'], {
      env: childEnvironment({}),
      cwd: join(path, 'reference'),
    }).exitCode,
  ).toBe(0)

  const result = deleteCommand(path, {
    root,
    cwd: root,
    platform: 'linux',
    search,
  })

  expect(result).toEqual({
    kind: 'folder',
    command: `rm -r ${shellQuoted(path)}`,
    note: 'Git then shows its tracked files as deleted, ready to commit.',
  })

  paste(result, root)
  expect(existsSync(path)).toBe(false)
})

// git does not read a file whose index entry is marked assume-unchanged or
// skip-worktree, and git rm -r skips a skip-worktree entry. So such a folder
// takes rm, and the note says that Git does not show every deletion.
test.each([
  [
    'an edit hidden by assume-unchanged',
    (run: (...args: string[]) => void, path: string) => {
      run('update-index', '--assume-unchanged', 'skills/review-check/SKILL.md')
      writeFileSync(join(path, 'SKILL.md'), 'Edited.\n')
    },
  ],
  [
    'a skip-worktree entry',
    (run: (...args: string[]) => void) =>
      run('update-index', '--skip-worktree', 'skills/review-check/SKILL.md'),
  ],
  [
    'files outside the sparse checkout',
    (run: (...args: string[]) => void, path: string) => {
      run('sparse-checkout', 'set', '--no-cone', '/other/')
      folder(dirname(dirname(path)), 'skills/review-check')
    },
  ],
])('deleteCommand gives rm for a tracked folder with %s', (_, change) => {
  if (!git || process.platform === 'win32') return

  const { root, search, run, commit } = repository()
  const path = folder(root, 'skills/review-check')
  folder(root, 'other')
  run('add', '.')
  commit()
  change(run, path)
  expect(existsSync(join(path, 'SKILL.md'))).toBe(true)

  const result = deleteCommand(path, {
    root,
    cwd: root,
    platform: 'linux',
    search,
  })

  expect(result).toEqual({
    kind: 'folder',
    command: `rm -r ${shellQuoted(path)}`,
    note: 'Git does not show the deletion of a tracked file that the index marks assume-unchanged or skip-worktree, as a sparse checkout does for files outside it.',
  })

  paste(result, root)
  expect(existsSync(path)).toBe(false)
})
