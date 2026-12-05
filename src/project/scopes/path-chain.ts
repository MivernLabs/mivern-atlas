import { join } from 'node:path'

export function projectPathChain(
  root: string,
  relativeDirectory = '',
): string[] {
  const directories = [root]

  let directory = root

  for (const component of relativeDirectory.split('/').filter(Boolean)) {
    directory = join(directory, component)
    directories.push(directory)
  }

  return directories
}
