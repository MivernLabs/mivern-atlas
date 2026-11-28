import { dirname, join } from 'node:path'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { type DeleteCommand, deleteCommand } from '../../src/git/index.ts'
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
      kind: 'folder',
      command: `rm -r ${fill(posix)}`,
    })

    expect(deleteCommand(path, { ...options, platform: 'win32' })).toEqual({
      kind: 'folder',
      command: `Remove-Item -LiteralPath ${fill(windows)} -Recurse -Force`,
    })
  },
)

function repository(name = '') {
  const root = join(directory('atlas-delete-'), name)
  mkdirSync(root, { recursive: true })
  const search = { path: dirname(git!) }

  const run = (...args: string[]) =>
    expect(Bun.spawnSync([git!, ...args], { cwd: root }).exitCode).toBe(0)

  run('init', '--quiet')

  const commit = () =>
    run(
      '-c',
      'user.name=Atlas Test',
      '-c',
      'user.email=atlas@example.invalid',
      'commit',
      '--quiet',
      '--no-gpg-sign',
      '-m',
      'Add files',
    )

  return { root, search, run, commit }
}

// The one command Atlas prints for a folder or a link.
function single(result: DeleteCommand): string {
  if (result.kind !== 'folder' && result.kind !== 'link')
    throw new Error(`Expected one command, got ${JSON.stringify(result)}`)

  return result.command
}

// Runs a printed POSIX command in cwd, as a user pastes it into a shell.
function paste(printed: DeleteCommand | string, cwd: string) {
  const command = typeof printed === 'string' ? printed : single(printed)
  const result = Bun.spawnSync(['/bin/sh', '-c', command], { cwd })
  expect(result.stderr.toString()).toBe('')
  expect(result.exitCode).toBe(0)
}

test.skipIf(!git)('deleteCommand gives git rm for a folder git tracks', () => {
  const { root, search, run, commit } = repository()
  const path = folder(root, 'skills/review-check')
  run('add', 'skills/review-check/SKILL.md')
  commit()

  expect(
    deleteCommand(path, { root, cwd: root, platform: 'linux', search }),
  ).toEqual({ kind: 'folder', command: `git rm -r ${path}` })

  const elsewhere = directory('atlas-delete-cwd-')

  expect(
    deleteCommand(path, { root, cwd: elsewhere, platform: 'linux', search }),
  ).toEqual({ kind: 'folder', command: `git -C ${root} rm -r ${path}` })

  // An untracked folder in the same work tree takes rm.
  const untracked = folder(root, 'skills/other')

  expect(
    deleteCommand(untracked, { root, cwd: root, platform: 'linux', search }),
  ).toEqual({ kind: 'folder', command: `rm -r ${untracked}` })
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

  const { root, search, run, commit } = repository()
  const path = folder(root, 'skills/review-check')
  writeFileSync(join(root, '.gitignore'), '*.log\n')
  run('add', '.gitignore', 'skills/review-check/SKILL.md')
  commit()
  add(path)

  const note = 'Git then shows its tracked files as deleted, ready to commit.'

  expect(
    deleteCommand(path, { root, cwd: root, platform: 'linux', search }),
  ).toEqual({ kind: 'folder', command: `rm -r ${path}`, note })

  expect(
    deleteCommand(path, { root, cwd: root, platform: 'win32', search }),
  ).toEqual({
    kind: 'folder',
    command: `Remove-Item -LiteralPath '${shown(path)}' -Recurse -Force`,
    note,
  })
})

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
    command: `rm -r ${path}`,
    note: 'Git then shows its tracked files as deleted, ready to commit.',
  })

  paste(result, root)
  expect(existsSync(path)).toBe(false)
})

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
    Bun.spawnSync([git, 'init', '--quiet'], { cwd: nested }).exitCode,
  ).toBe(0)

  const result = deleteCommand(path, {
    root,
    cwd: nested,
    platform: 'linux',
    search,
  })

  expect(result).toEqual({
    kind: 'folder',
    command: `git -C ${root} rm -r ${path}`,
  })

  paste(result, nested)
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
    command: `rm -r ${path}`,
    note: 'Git then shows its tracked files as deleted, ready to commit.',
  })

  paste(result, root)
  expect(existsSync(path)).toBe(false)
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
    command: `rm -r ${path}`,
    note: 'Git does not show the deletion of a tracked file that the index marks assume-unchanged or skip-worktree, as a sparse checkout does for files outside it.',
  })

  paste(result, root)
  expect(existsSync(path)).toBe(false)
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
