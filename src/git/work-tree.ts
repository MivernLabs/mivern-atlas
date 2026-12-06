import { dirname } from 'node:path'
import { type GitSearch, readGit, toolEnvironment } from './command.ts'

// Count Git's prefix components so the root keeps cwd's spelling, including
// Windows short names that Git expands in --show-toplevel.
export function gitWorkTree(
  cwd: string,
  git: (args: string[]) => Buffer | undefined,
): string | undefined {
  const prefix = git(['rev-parse', '--show-prefix'])?.toString('utf8')

  return prefix === undefined ? undefined : workTreeRoot(cwd, prefix)
}

type WorkTreeStatus =
  { kind: 'inside'; root: string } | { kind: 'outside' } | { kind: 'unknown' }

export function gitWorkTreeStatus(options: {
  root: string
  cwd: string
  search?: GitSearch
}): WorkTreeStatus {
  const env = toolEnvironment()

  // A redirected Git repository may track this folder even when discovery
  // from the folder itself would find no work tree.
  if (
    [
      env.GIT_DIR,
      env.GIT_WORK_TREE,
      env.GIT_COMMON_DIR,
      env.GIT_IMPLICIT_WORK_TREE,
    ].some((value) => value !== undefined)
  ) {
    return { kind: 'unknown' }
  }

  delete env.GIT_CEILING_DIRECTORIES
  env.GIT_DISCOVERY_ACROSS_FILESYSTEM = '1'
  env.LC_ALL = 'C'

  const result = readGit(
    {
      ...options,
      args: ['rev-parse', '--show-prefix', '--is-inside-work-tree'],
    },
    env,
  )

  if (!result || result.error || result.signal !== null)
    return { kind: 'unknown' }

  const error = result.stderr.toString().trimEnd()

  if (
    result.status === 128 &&
    result.stdout.length === 0 &&
    error ===
      'fatal: not a git repository (or any of the parent directories): .git'
  )
    return { kind: 'outside' }

  if (result.status !== 0) return { kind: 'unknown' }

  const output = /^(.*)\r?\n(true|false)\r?\n$/s.exec(result.stdout.toString())

  if (output?.[2] === 'false' && output[1] === '' && error === '')
    return { kind: 'outside' }
  if (output?.[2] === 'true' && output[1] !== undefined)
    return { kind: 'inside', root: workTreeRoot(options.cwd, output[1]) }

  return { kind: 'unknown' }
}

function workTreeRoot(cwd: string, prefix: string): string {
  let root = cwd
  const levels = prefix.split('/').length - 1

  for (let level = 0; level < levels; level++) root = dirname(root)

  return root
}
