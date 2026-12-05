import { join, relative } from 'node:path'
import { hosts, skillDirs } from '../hosts/index.ts'
import {
  inside,
  pathValue,
  portablePath,
  readStateBytes,
  skillStateFiles,
  tryPhysicalPath,
} from '../files/index.ts'
import { appendAttributes, attributesPattern } from '../git/index.ts'
import { localSourceFolders } from '../skills/index.ts'
import { type ProjectContext, destination, label } from './context.ts'
import { type ManifestLocation } from './manifest-file.ts'

export type InitAttributes = {
  path: string
  destination: string
  file: string
  current: Buffer | undefined
  value: Buffer
}

export function planInitAttributes(
  context: ProjectContext,
  location: ManifestLocation,
): InitAttributes | undefined {
  const user = context.scope === 'user'
  const directory = user ? context.directory : context.root
  const root = pathValue(context.root)
  const physical = user ? join(root.resolved, '.atlas') : root.resolved
  const path = join(directory, '.gitattributes')
  const file = label(context, path)
  const current = readStateBytes(path, file)

  const installs = user
    ? []
    : hosts.flatMap((host) => skillDirs(host, 'project'))

  const attributes = new Set([
    ...[
      location.path,
      context.lockfile,
      ...skillStateFiles.map((name) => join(directory, name)),
    ].map((file) => attributesPattern(portablePath(relative(directory, file)))),
    ...installs.map((route) => attributesPattern(route, true)),
  ])

  for (const { folder, pinnedFiles } of localSourceFolders(
    root,
    context.scope,
  )) {
    const resolved = tryPhysicalPath(folder) ?? folder

    if (!inside(physical, resolved)) continue
    if (installs.some((route) => inside(join(physical, route), resolved)))
      continue

    const route = portablePath(relative(physical, resolved))

    if (route) attributes.add(attributesPattern(route, true))
    else
      for (const file of pinnedFiles())
        if (file.toLowerCase() !== '.gitattributes')
          attributes.add(attributesPattern(file))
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
