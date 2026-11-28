import { basename, dirname } from 'node:path'
import {
  inside,
  portablePath,
  shellWord,
  tryPhysicalPath,
} from '../files/index.ts'
import { type GitSearch, runGit } from './command.ts'

// The command a user runs to delete a folder that Atlas keeps: git rm when
// git tracks files in it, rm on POSIX and Remove-Item on Windows otherwise.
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
): string {
  const { root, cwd = process.cwd(), platform = process.platform } = options
  const quote = platform === 'win32' ? powerShellWord : shellWord
  const physical = tryPhysicalPath(path) ?? path
  const work = trackedWorkTree(physical, root, options.search)
  const target = quote(portablePath(physical))

  if (work !== undefined) {
    const here = tryPhysicalPath(cwd) ?? cwd

    return inside(work, here)
      ? `git rm -r ${target}`
      : `git -C ${quote(portablePath(work))} rm -r ${target}`
  }

  return platform === 'win32'
    ? `Remove-Item -Recurse ${target}`
    : `rm -r ${target}`
}

// The work tree that tracks files below path, or undefined when git tracks
// none or cannot tell.
function trackedWorkTree(
  path: string,
  root: string,
  search: GitSearch | undefined,
): string | undefined {
  const cwd = dirname(path)
  const git = (args: string[]) => runGit({ root, cwd, args, search })
  const listed = git(['ls-files', '-z', '--', basename(path)])

  if (!listed || listed.length === 0) return undefined

  const top = git(['rev-parse', '--show-toplevel'])?.toString('utf8').trim()

  return top ? (tryPhysicalPath(top) ?? top) : undefined
}

// A PowerShell single-quoted string, which expands nothing.
function powerShellWord(value: string): string {
  return /^[\w./@:=+\\-]+$/.test(value)
    ? value
    : `'${value.replaceAll("'", "''")}'`
}
