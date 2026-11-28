import { basename, dirname } from 'node:path'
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
// deletes it when git tracks every entry in it. git rm leaves untracked and
// ignored files and empty folders, so a folder that holds any of them takes
// rm on POSIX and Remove-Item on Windows, which delete the whole folder.
// root is the project or home the folder belongs to, so Atlas never runs a
// git found there. The path is absolute, so the command works from any
// folder inside the same work tree.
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

  const removal = windows
    ? `Remove-Item -LiteralPath ${powerShellString(shown)} -Recurse`
    : `rm -r ${target}`

  if (tracked === undefined) return { command: removal }

  if (tracked.untracked)
    return {
      command: removal,
      note: 'Git then shows its tracked files as deleted, ready to commit.',
    }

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
// holds entries git does not track, or undefined when git tracks none or
// cannot tell. An error while listing the other entries counts as some.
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

  const top = git(['rev-parse', '--show-toplevel'])?.toString('utf8').trim()

  if (!top) return undefined

  // Without exclude options, --others lists ignored files too. --directory
  // also lists empty folders.
  const others = git(['ls-files', '-z', '--others', '--directory', '--', name])

  return {
    work: tryPhysicalPath(top) ?? top,
    untracked: others === undefined || others.length > 0,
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
