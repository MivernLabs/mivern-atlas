import { basename, dirname, join } from 'node:path'
import { lstatSync } from 'node:fs'
import {
  folderCase,
  inside,
  portablePath,
  powerShellString,
  powerShellWord,
  shellWord,
  tryPhysicalPath,
} from '../files/index.ts'
import { type GitSearch, runGit } from './command.ts'
import { deleteFolderPath } from './delete-path.ts'
import { linksBelow } from './delete-tree-scan.ts'

// How to delete a folder that Atlas keeps. A folder command deletes the
// whole folder, and note says what Git shows afterwards when the command is
// not git rm. A link command deletes only the link at the path. On Windows,
// links lists the commands that delete each link inside the folder, which
// the user runs before Atlas gives a folder command. unsearched means the
// folder holds too many entries for Atlas to rule out a link on Windows, so
// Atlas gives no command. unprintable means a path in the command ends with
// a line break, which no POSIX word on one line can name.
export type DeleteCommand =
  | { kind: 'folder'; command: string; note?: string }
  | { kind: 'link'; command: string }
  | { kind: 'links'; commands: string[] }
  | { kind: 'unsearched' }
  | { kind: 'unprintable' }

type DeleteOptions = {
  root: string
  cwd?: string
  platform?: NodeJS.Platform
  search?: GitSearch
  // How many entries the link search reads before it stops. Tests lower it.
  limit?: number
}

// The command a user runs to delete a folder that Atlas keeps. git rm -r
// deletes it when git tracks every entry in it, each file matches the last
// commit and no index entry hides its file from git. git rm leaves untracked
// and ignored files and empty folders, it refuses a file with an edit or a
// staged change, and it skips a file outside the sparse checkout. Such a
// folder takes rm on POSIX and Remove-Item on Windows, which delete the
// whole folder. root is the project or home the folder belongs to, so Atlas
// never runs a git found there. The path is absolute, so the command works
// from any folder inside the same work tree.
//
// Remove-Item needs -Force for hidden and read-only files. The path is the
// folder's physical path, so it is not a link itself. Windows PowerShell 5.1
// can follow a link inside the folder and delete the files it points to,
// which PowerShell 6 fixed (PowerShell issue 621). So on Windows a folder
// that holds links gets the commands that delete those links instead, and a
// folder too large to search gets no command. rm never follows a link inside
// the folder.
//
// A link at the path itself leads to a folder Atlas never checked, such as
// the user's own. Its physical path would name that folder, so Atlas prints
// a command that deletes only the link.
//
// git rm cannot delete the folder the shell runs in, and Remove-Item cannot
// delete the folder PowerShell runs in. From inside the folder, the command
// first changes to a folder outside it, on the same line. rm deletes the
// folder a POSIX shell runs in.
//
// A command that would name a path ending with a line break is not printed.
export function deleteCommand(
  path: string,
  options: DeleteOptions,
): DeleteCommand {
  const windows = (options.platform ?? process.platform) === 'win32'
  let unprintable = false

  const quote = (value: string) => {
    const word = windows ? powerShellWord(value) : shellWord(value)

    if (word === undefined) unprintable = true

    return word ?? ''
  }

  const found = chooseCommand(path, options, quote)

  return unprintable ? { kind: 'unprintable' } : found
}

function chooseCommand(
  path: string,
  options: DeleteOptions,
  quote: (value: string) => string,
): DeleteCommand {
  const { root, cwd = process.cwd(), platform = process.platform } = options
  const windows = platform === 'win32'

  const deleteLink = (shown: string) =>
    windows
      ? `(Get-Item -LiteralPath ${powerShellString(shown)} -Force).Delete()`
      : `rm ${quote(shown)}`

  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
    const parent = dirname(path)

    const shown = portablePath(
      join(tryPhysicalPath(parent) ?? parent, basename(path)),
    )

    return { kind: 'link', command: deleteLink(shown) }
  }

  const physical = deleteFolderPath(path)
  const shown = portablePath(physical)
  const target = quote(shown)
  const here = tryPhysicalPath(cwd) ?? cwd
  const within = inside(physical, here)

  const leave = (folder: string) =>
    windows
      ? `Set-Location -LiteralPath ${powerShellString(portablePath(folder))}; `
      : `cd ${quote(portablePath(folder))} && `

  const tracked = trackedWorkTree(physical, root, options.search)
  const untracked = tracked === undefined ? undefined : tracked.untracked

  if (tracked === undefined || untracked !== undefined) {
    // Windows PowerShell 5.1 can follow a link that Remove-Item meets, so
    // Atlas searches the folder for links before it chooses Remove-Item. A
    // regular file holds no links.
    const file = lstatSync(physical, { throwIfNoEntry: false })?.isFile()
    const links = windows && !file ? linksBelow(physical, options.limit) : []

    if (links === 'unknown') return { kind: 'unsearched' }

    if (links.length > 0)
      return {
        kind: 'links',
        commands: links.map((link) => deleteLink(portablePath(link))),
      }

    const command = windows
      ? `${within ? leave(dirname(physical)) : ''}Remove-Item -LiteralPath ${powerShellString(shown)} -Recurse -Force`
      : `rm -r ${target}`

    return untracked === undefined
      ? { kind: 'folder', command }
      : { kind: 'folder', command, note: notes[untracked] }
  }

  // A pathspec with these characters is a pattern that can match other paths.
  const literal = /[*?[\\]/.test(shown) ? '--literal-pathspecs ' : ''

  // git rm -r deletes a tracked link's entry and not the folder it leads to,
  // so a folder that Git tracks whole takes git rm without a link search,
  // however many entries it holds.
  if (within)
    return {
      kind: 'folder',
      command: `${leave(tracked.work)}git ${literal}rm -r ${target}`,
    }

  return inside(tracked.work, here) && !nestedRepository(tracked.work, here)
    ? { kind: 'folder', command: `git ${literal}rm -r ${target}` }
    : {
        kind: 'folder',
        command: `git -C ${quote(portablePath(tracked.work))} ${literal}rm -r ${target}`,
      }
}

// What Git shows after rm deletes a folder with tracked files. Git does not
// read a file whose index entry is marked assume-unchanged or skip-worktree,
// so it does not show that file as deleted. Atlas counts a whole sparse
// checkout as hidden.
const notes = {
  shown: 'Git then shows its tracked files as deleted, ready to commit.',
  hidden:
    'Git does not show the deletion of a tracked file that the index marks assume-unchanged or skip-worktree, as a sparse checkout does for files outside it.',
} as const

// The work tree that tracks files below path and, when the folder also
// holds entries git rm -r would leave, refuse or skip, what Git shows after
// rm deletes it. undefined means git tracks none or cannot tell. An error
// while listing the other entries counts as some, as does a repository
// without a commit.
function trackedWorkTree(
  path: string,
  root: string,
  search: GitSearch | undefined,
): { work: string; untracked?: keyof typeof notes } | undefined {
  const cwd = dirname(path)

  const git = (args: string[]) => runGit({ root, cwd, args, search })
  const name = basename(path)
  const exact = git(['ls-files', '-z', '--', `:(literal)${name}`])

  if (exact === undefined) return undefined

  const caseRenamed = exact.length === 0

  if (caseRenamed && !folderCase(cwd)?.folds) return undefined

  const pathspec = caseRenamed ? `:(icase,literal)${name}` : `:(literal)${name}`

  const listed = caseRenamed ? git(['ls-files', '-z', '--', pathspec]) : exact

  if (!listed || listed.length === 0) return undefined

  // The work tree lies one folder above cwd for each folder in the prefix
  // git reports, so Atlas names it in the path's spelling. git prints the
  // work tree's own path in git's spelling, which on Windows can differ, as
  // C:/Users/runneradmin does from the short name C:/Users/RUNNER~1 in the
  // same path. Atlas would then fail to see that the path lies inside it. The
  // prefix ends each folder with a "/", and git adds a newline.
  const prefix = git(['rev-parse', '--show-prefix'])?.toString('utf8')

  if (prefix === undefined) return undefined

  const levels = prefix.split('/').length - 1
  let work = cwd

  for (let level = 0; level < levels; level++) work = dirname(work)

  // -v tags each entry. A lowercase tag marks an assume-unchanged entry,
  // whose edit git does not see, and S marks a skip-worktree entry. git rm
  // refuses any path outside a sparse checkout, also a file there that git
  // tags H because it exists, and git marks it skip-worktree again later.
  // git config fails when the option is unset.
  const tags = git(['ls-files', '-z', '-v', '--', pathspec])
  const sparse = git(['config', '--bool', 'core.sparseCheckout'])

  const hidden =
    tags === undefined ||
    sparse?.toString('utf8').trim() === 'true' ||
    tags
      .toString('utf8')
      .split('\0')
      .some((entry) => /^([a-z]|S) /.test(entry))

  if (hidden) return { work, untracked: 'hidden' }

  // Git cannot remove a case-renamed copy using its on-disk name.
  if (caseRenamed) return { work, untracked: 'shown' }

  // Without exclude options, --others lists ignored files too. --directory
  // also lists empty folders. --modified lists files that differ from the
  // index, and the cached diff lists those whose index entry differs from
  // the last commit.
  const others = [
    git(['ls-files', '-z', '--others', '--directory', '--', pathspec]),
    git(['ls-files', '-z', '--modified', '--', pathspec]),
    git(['diff', '--cached', '--name-only', '-z', 'HEAD', '--', pathspec]),
  ]

  const changed = others.some(
    (found) => found === undefined || found.length > 0,
  )

  // git rm -r removes a submodule's gitlink and keeps the folder that holds
  // its checkout, so a folder with a submodule or a nested repository takes
  // rm too. Atlas looks for a nested repository only in a folder Git
  // otherwise shows unchanged, so the folders it reads are the tracked ones.
  const staged = git(['ls-files', '-z', '--stage', '--', pathspec])

  const submodule =
    changed ||
    staged === undefined ||
    staged
      .toString('utf8')
      .split('\0')
      .some((line) => line.startsWith('160000 ')) ||
    trackedRepository(cwd, listed)

  return submodule ? { work, untracked: 'shown' } : { work }
}

// Whether a folder that holds a tracked file also holds a .git entry, as a
// nested repository does. Git lists such an entry in no ls-files output.
// Git lists every other folder below the path, one that holds a nested
// repository included, as untracked, so these folders are the only ones the
// other checks miss. listed holds the tracked paths relative to cwd. A
// folder Atlas cannot read, or a file in place of a folder, may hide a
// repository, so it counts as one and the folder gets no git rm.
function trackedRepository(cwd: string, listed: Buffer): boolean {
  const folders = new Set<string>()

  for (const file of listed.toString('utf8').split('\0')) {
    for (let folder = dirname(file); folder !== '.'; folder = dirname(folder))
      folders.add(folder)
  }

  return [...folders].some((folder) => {
    try {
      return (
        lstatSync(join(cwd, folder, '.git'), { throwIfNoEntry: false }) !==
        undefined
      )
    } catch {
      return true
    }
  })
}

// Whether a folder between here and the work tree, here included, holds its
// own repository. git then runs in that repository, which does not track the
// path, so the command must name the work tree with git -C.
function nestedRepository(work: string, here: string): boolean {
  for (let folder = here; folder !== work; folder = dirname(folder)) {
    if (lstatSync(join(folder, '.git'), { throwIfNoEntry: false })) return true
    if (dirname(folder) === folder) return true
  }

  return false
}
