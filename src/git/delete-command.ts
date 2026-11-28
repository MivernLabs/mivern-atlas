import { basename, dirname, join } from 'node:path'
import { type Stats, lstatSync, readdirSync } from 'node:fs'
import {
  inside,
  portablePath,
  shellWord,
  tryPhysicalPath,
} from '../files/index.ts'
import { type GitSearch, runGit } from './command.ts'

// How to delete a folder that Atlas keeps. note says what git shows
// afterwards, when the command is not git rm. link is set when the path is a
// link, and the command then deletes only the link.
export type DeleteCommand = { command: string; note?: string; link?: true }

// The command a user runs to delete a folder that Atlas keeps. git rm -r
// deletes it when git tracks every entry in it and each file matches the
// last commit. git rm leaves untracked and ignored files and empty folders,
// and it refuses a file with an edit or a staged change. Such a folder takes
// rm on POSIX and Remove-Item on Windows, which delete the whole folder.
// root is the project or home the folder belongs to, so Atlas never runs a
// git found there. The path is absolute, so the command works from any
// folder inside the same work tree.
//
// Remove-Item needs -Force for hidden and read-only files. The path is the
// folder's physical path, so it is not a link itself. Windows PowerShell 5.1
// can follow a link inside the folder and delete the files it points to,
// which PowerShell 6 fixed (PowerShell issue 621), so the note asks the user
// to delete those links first. rm never follows a link inside the folder.
//
// A link at the path itself leads to a folder Atlas never checked, such as
// the user's own. Its physical path would name that folder, so Atlas prints
// a command that deletes only the link.
export function deleteCommand(
  path: string,
  options: {
    root: string
    cwd?: string
    platform?: NodeJS.Platform
    search?: GitSearch
  },
): DeleteCommand {
  const { root, cwd = process.cwd(), platform = process.platform } = options
  const windows = platform === 'win32'
  const quote = windows ? powerShellWord : shellWord

  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
    const parent = dirname(path)

    const shown = portablePath(
      join(tryPhysicalPath(parent) ?? parent, basename(path)),
    )

    return {
      command: windows
        ? `(Get-Item -LiteralPath ${powerShellString(shown)}).Delete()`
        : `rm ${quote(shown)}`,
      link: true,
    }
  }

  const physical = tryPhysicalPath(path) ?? path
  const tracked = trackedWorkTree(physical, root, options.search)
  const shown = portablePath(physical)
  const target = quote(shown)
  const link = windows ? firstLink(physical) : undefined

  const removal = windows
    ? `Remove-Item -LiteralPath ${powerShellString(shown)} -Recurse -Force`
    : `rm -r ${target}`

  const advice =
    "Windows PowerShell 5.1 can delete the files a link points to, so first delete each link with (Get-Item -LiteralPath '<link>').Delete()."

  const links =
    link === undefined
      ? []
      : link === 'unknown'
        ? [`It holds too many entries for Atlas to check for links. ${advice}`]
        : [`It holds links, such as ${portablePath(link)}. ${advice}`]

  const command = (notes: string[]) =>
    notes.length === 0
      ? { command: removal }
      : { command: removal, note: notes.join(' ') }

  if (tracked === undefined) return command(links)

  if (tracked.untracked)
    return command([
      'Git then shows its tracked files as deleted, ready to commit.',
      ...links,
    ])

  const here = tryPhysicalPath(cwd) ?? cwd
  // A pathspec with these characters is a pattern that can match other paths.
  const literal = /[*?[\\]/.test(shown) ? '--literal-pathspecs ' : ''

  return inside(tracked.work, here) && !nestedRepository(tracked.work, here)
    ? { command: `git ${literal}rm -r ${target}` }
    : {
        command: `git -C ${quote(portablePath(tracked.work))} ${literal}rm -r ${target}`,
      }
}

// The work tree that tracks files below path and whether the folder also
// holds entries git rm -r would leave or refuse, or undefined when git tracks
// none or cannot tell. An error while listing the other entries counts as
// some, as does a repository without a commit.
function trackedWorkTree(
  path: string,
  root: string,
  search: GitSearch | undefined,
): { work: string; untracked: boolean } | undefined {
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

  return {
    work: tryPhysicalPath(top) ?? top,
    untracked:
      submodule ||
      others.some((found) => found === undefined || found.length > 0),
  }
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
  return findBelow(path, (name) => name === '.git') !== undefined
}

// The first link below path, or undefined.
function firstLink(path: string): Found {
  return findBelow(path, (_, info) => info?.isSymbolicLink() === true)
}

// The first entry a search found, undefined when there is none, or
// "unknown" when the search stopped before it read every entry.
type Found = string | 'unknown' | undefined

// The first entry below path that found accepts. The search does not follow
// links and stops after a bounded number of entries. A skill copy stays far
// below that bound, but a folder the user changed may not.
function findBelow(
  path: string,
  found: (name: string, info: Stats | undefined) => boolean,
): Found {
  const pending = [path]
  let seen = 0

  while (pending.length > 0) {
    if (seen >= 100_000) return 'unknown'

    const folder = pending.pop()!
    let names: string[]

    try {
      names = readdirSync(folder)
    } catch {
      continue
    }

    for (const name of names) {
      const entry = join(folder, name)
      const info = lstatSync(entry, { throwIfNoEntry: false })
      seen++

      if (found(name, info)) return entry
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
