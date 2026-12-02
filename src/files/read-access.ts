import { accessSync, constants, lstatSync } from 'node:fs'
import { dirname } from 'node:path'
import { isAccessDenied, portablePath } from './paths.ts'

export type ReadKind = 'file' | 'directory'

export function deniedReadMessage(path: string, kind: ReadKind): string {
  const access = kind === 'directory' ? 'read and search' : 'read'

  return `Atlas cannot read ${portablePath(path)}. Give your account ${access} access to it, then rerun the command.`
}

// Start with the nearest parent. If its attributes are inaccessible, keep
// walking up until Atlas can identify the folder that blocks the lookup.
export function readLookupMessage(path: string, kind: ReadKind): string {
  let folder = dirname(path)

  while (folder !== path) {
    let entry

    try {
      entry = lstatSync(folder, { throwIfNoEntry: false })
    } catch (error) {
      if (!isAccessDenied(error)) throw error
    }

    if (entry?.isDirectory() || entry?.isSymbolicLink()) {
      try {
        accessSync(folder, constants.X_OK)
      } catch (error) {
        if (!isAccessDenied(error)) throw error

        return deniedReadMessage(folder, 'directory')
      }
    }

    const above = dirname(folder)

    if (above === folder) break

    folder = above
  }

  return deniedReadMessage(path, kind)
}

export function statForRead(path: string, kind: ReadKind = 'file') {
  try {
    return lstatSync(path, { throwIfNoEntry: false })
  } catch (error) {
    if (!isAccessDenied(error)) throw error

    throw new Error(readLookupMessage(path, kind), { cause: error })
  }
}
