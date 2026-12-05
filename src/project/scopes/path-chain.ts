import { join } from 'node:path'

export function projectPathChain(root: string, folder = ''): string[] {
  const directories = [root]

  for (const component of folder.split('/').filter(Boolean)) {
    directories.push(join(directories.at(-1)!, component))
  }

  return directories
}
