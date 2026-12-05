import { basename } from 'node:path'

export function skillFolderConflicts(
  resources: readonly { path: string }[],
): Error[] {
  const folders = new Map<string, string[]>()

  for (const { path } of resources) {
    const name = basename(path)
    const paths = folders.get(name)

    if (paths) paths.push(path)
    else folders.set(name, [path])
  }

  return [...folders.values()]
    .filter((paths) => paths.length > 1)
    .map(
      (paths) =>
        new Error(
          `Skill folders ${paths.map((path) => JSON.stringify(path)).join(', ')} share a folder name. Give each folder a different name and update the descriptor paths.`,
        ),
    )
}
