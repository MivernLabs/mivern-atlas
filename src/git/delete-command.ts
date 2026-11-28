import { basename, dirname, join } from 'node:path'
import { type Stats, lstatSync, readdirSync } from 'node:fs'
import {
  inside,
  portablePath,
  shellWord,
  tryPhysicalPath,
} from '../files/index.ts'
import { type GitSearch, runGit } from './command.ts'

// How to delete a folder that Atlas keeps. A folder command deletes the
// whole folder, and note says what Git shows afterwards when the command is
// not git rm. A link command deletes only the link at the path. On Windows,
// links lists the commands that delete each link inside the folder, which
// the user runs before Atlas gives a folder command. unsearched means the
// folder holds too many entries for Atlas to rule out a link on Windows, so
// Atlas gives no command.
export type DeleteCommand =
  | { kind: 'folder'; command: string; note?: string }
  | { kind: 'link'; command: string }
  | { kind: 'links'; commands: string[] }
  | { kind: 'unsearched' }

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
export function deleteCommand(
  path: string,
  options: {
    root: string
    cwd?: string
    platform?: NodeJS.Platform
    search?: GitSearch
    // How many entries the link search reads before it stops. Tests lower it.
    limit?: number
  },
): DeleteCommand {
  const { root, cwd = process.cwd(), platform = process.platform } = options
  const windows = platform === 'win32'
  const quote = windows ? powerShellWord : shellWord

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

  const physical = tryPhysicalPath(path) ?? path
  const shown = portablePath(physical)
  const target = quote(shown)
  const here = tryPhysicalPath(cwd) ?? cwd
  const within = inside(physical, here)

  // Windows PowerShell 5.1 can follow a link that Remove-Item meets, so
  // Atlas searches the folder for links before it chooses any command.
  const links = windows ? linksBelow(physical, options.limit) : []

  if (links === 'unknown') return { kind: 'unsearched' }

  const leave = (folder: string) =>
    windows
      ? `Set-Location -LiteralPath ${powerShellString(portablePath(folder))}; `
      : `cd ${quote(portablePath(folder))} && `

  const tracked = trackedWorkTree(physical, root, options.search)
  const untracked = tracked === undefined ? undefined : tracked.untracked

  if (tracked === undefined || untracked !== undefined) {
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
  // so a folder that Git tracks whole takes git rm with links too.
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

  const git = (args: string[]) =>
    runGit({ root, cwd, args: ['--literal-pathspecs', ...args], search })

  const name = basename(path)
  const listed = git(['ls-files', '-z', '--', name])

  if (!listed || listed.length === 0) return undefined

  // Only the final newline goes. A folder name can end with a space or a
  // carriage return.
  const top = git(['rev-parse', '--show-toplevel'])
    ?.toString('utf8')
    .replace(/\n$/, '')

  if (!top) return undefined

  const work = tryPhysicalPath(top) ?? top

  // -v tags each entry. A lowercase tag marks an assume-unchanged entry,
  // whose edit git does not see, and S marks a skip-worktree entry. git rm
  // refuses any path outside a sparse checkout, also a file there that git
  // tags H because it exists, and git marks it skip-worktree again later.
  // git config fails when the option is unset.
  const tags = git(['ls-files', '-z', '-v', '--', name])
  const sparse = git(['config', '--bool', 'core.sparseCheckout'])

  const hidden =
    tags === undefined ||
    sparse?.toString('utf8').trim() === 'true' ||
    tags
      .toString('utf8')
      .split('\0')
      .some((entry) => /^([a-z]|S) /.test(entry))

  if (hidden) return { work, untracked: 'hidden' }

  // Without exclude options, --others lists ignored files too. --directory
  // also lists empty folders. --modified lists files that differ from the
  // index, and the cached diff lists those whose index entry differs from
  // the last commit.
  const others = [
    git(['ls-files', '-z', '--others', '--directory', '--', name]),
    git(['ls-files', '-z', '--modified', '--', name]),
    git(['diff', '--cached', '--name-only', '-z', 'HEAD', '--', name]),
  ]

  // git rm -r removes a submodule's gitlink and keeps the folder that holds
  // its checkout, so a folder with a submodule or a nested repository takes
  // rm too.
  const staged = git(['ls-files', '-z', '--stage', '--', name])

  const submodule =
    staged === undefined ||
    staged
      .toString('utf8')
      .split('\0')
      .some((line) => line.startsWith('160000 ')) ||
    holdsRepository(path)

  return submodule ||
    others.some((found) => found === undefined || found.length > 0)
    ? { work, untracked: 'shown' }
    : { work }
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

// Whether a .git entry lies below path. The search stops after a bounded
// number of entries, which skill copies stay far below.
function holdsRepository(path: string): boolean {
  return findBelow(path, (entry) => basename(entry) === '.git') !== undefined
}

// The links below path, or "unknown" when the search stopped before it read
// every entry. The search does not enter a link, so deleting these links
// leaves the folder without any.
function linksBelow(path: string, limit?: number): string[] | 'unknown' {
  const links: string[] = []

  const searched = findBelow(
    path,
    (entry, info) => {
      if (info?.isSymbolicLink()) links.push(entry)

      return false
    },
    limit,
  )

  return searched === 'unknown' ? 'unknown' : links
}

// The first entry a search found, undefined when there is none, or
// "unknown" when the search stopped before it read every entry.
type Found = string | 'unknown' | undefined

// The first entry below path that found accepts. The search does not follow
// links and stops after a bounded number of entries. A skill copy stays far
// below that bound, but a folder the user changed may not. A folder it cannot
// read may hold anything, so the search then counts as stopped too.
function findBelow(
  path: string,
  found: (entry: string, info: Stats | undefined) => boolean,
  limit = 100_000,
): Found {
  const pending = [path]
  let seen = 0

  while (pending.length > 0) {
    if (seen >= limit) return 'unknown'

    const folder = pending.pop()!
    let names: string[]

    try {
      names = readdirSync(folder)
    } catch {
      return 'unknown'
    }

    for (const name of names) {
      const entry = join(folder, name)
      const info = lstatSync(entry, { throwIfNoEntry: false })
      seen++

      if (found(entry, info)) return entry
      if (info?.isDirectory()) pending.push(entry)
    }
  }
}

// PowerShell reads ', ‘, ’, ‚ and ‛ as single quotes, so each one doubles
// inside a single-quoted string, which expands nothing else.
function powerShellString(value: string): string {
  return `'${value.replace(/['‘’‚‛]/g, '$&$&')}'`
}

function powerShellWord(value: string): string {
  return /^[\w./@:=+\\-]+$/.test(value) ? value : powerShellString(value)
}
