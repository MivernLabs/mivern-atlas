import { dirname } from 'node:path'

// Count Git's prefix components so the root keeps cwd's spelling, including
// Windows short names that Git expands in --show-toplevel.
export function gitWorkTree(
  cwd: string,
  git: (args: string[]) => Buffer | undefined,
): string | undefined {
  const prefix = git(['rev-parse', '--show-prefix'])?.toString('utf8')

  if (prefix === undefined) return undefined

  let root = cwd
  const levels = prefix.split('/').length - 1

  for (let level = 0; level < levels; level++) root = dirname(root)

  return root
}
