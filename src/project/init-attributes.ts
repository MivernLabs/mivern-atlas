import { join, relative } from 'node:path'
import {
  inside,
  pathValue,
  portablePath,
  readStateBytes,
  skillStateFiles,
  tryPhysicalPath,
} from '../files/index.ts'
import { appendAttributes, skillFolderAttribute } from '../git/index.ts'
import { localSourceFolders } from '../skills/index.ts'
import { type ProjectContext, destination, label } from './context.ts'
import { type ManifestLocation } from './manifest-file.ts'

export function planInitAttributes(
  context: ProjectContext,
  location: ManifestLocation,
) {
  const user = context.scope === 'user'
  const directory = user ? context.directory : context.root
  const root = pathValue(context.root)
  const physical = user ? join(root.resolved, '.atlas') : root.resolved
  const path = join(directory, '.gitattributes')
  const file = label(context, path)
  const current = readStateBytes(path, file)

  const attributes = new Set([
    ...[
      location.path,
      context.lockfile,
      ...skillStateFiles.map((name) => join(directory, name)),
    ].map((file) => `/${portablePath(relative(directory, file))} -text`),
    '**/skills/** -text',
  ])

  for (const folder of localSourceFolders(root, context.scope)) {
    const resolved = tryPhysicalPath(folder) ?? folder

    if (!inside(physical, resolved)) continue

    const route = portablePath(relative(physical, resolved))

    // The shared rule covers each folder named skills and its descendants.
    if (route.split('/').includes('skills')) continue

    // A skill can live at the root of its repository.
    attributes.add(route ? skillFolderAttribute(route) : '/** -text')
  }

  const value = appendAttributes(current, [...attributes])

  if (value === undefined) return

  return {
    path,
    destination: destination(context, path),
    file,
    current,
    value,
  }
}
