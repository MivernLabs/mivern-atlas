import { basename, dirname, join } from 'node:path'
import { lstatSync, readdirSync } from 'node:fs'
import {
  inside,
  portablePath,
  shellWord,
  tryPhysicalPath,
} from '../files/index.ts'
import { type GitSearch, runGit } from './command.ts'

// How to delete a folder that Atlas keeps. note says what git shows
// afterwards, when the command is not git rm.
export type DeleteCommand = { command: string; note?: string }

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
  const physical = tryPhysicalPath(path) ?? path
  const tracked = trackedWorkTree(physical, root, options.search)
  const shown = portablePath(physical)
  const target = quote(shown)
  const link = windows ? firstLink(physical) : undefined

  const removal = windows
    ? `Remove-Item -LiteralPath ${powerShellString(shown)} -Recurse -Force`
    : `rm -r ${target}`

  const links =
    link === undefined
      ? []
      : [
          `It holds links, such as ${portablePath(link)}. Windows PowerShell 5.1 can delete the files a link points to, so first delete each link with (Get-Item -LiteralPath '<link>').Delete().`,
        ]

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

  return inside(tracked.work, here)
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

  // Only the final newline goes. A folder name can end with a space.
  const top = git(['rev-parse', '--show-toplevel'])
    ?.toString('utf8')
    .replace(/\r?\n$/, '')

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

  return {
    work: tryPhysicalPath(top) ?? top,
    untracked: others.some((found) => found === undefined || found.length > 0),
  }
}

// The first link below path, or undefined. The search stops after a
// bounded number of entries, which skill copies stay far below.
function firstLink(path: string): string | undefined {
  const pending = [path]
  let seen = 0

  while (pending.length > 0 && seen < 100_000) {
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

      if (info?.isSymbolicLink()) return entry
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
