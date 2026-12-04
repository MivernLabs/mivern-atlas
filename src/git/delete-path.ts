import { lstatSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { isUnresolvable, tryPhysicalPath } from '../files/index.ts'

// Bun's Windows realpath can keep the requested letter case. Use the native
// name for a case-only change in the same parent and keep the parent spelling
// that Atlas uses for its other paths, including short names.
export function deleteFolderPath(path: string): string {
  const physical = tryPhysicalPath(path) ?? path

  if (process.platform !== 'win32') return physical

  const parent = dirname(physical)
  const name = basename(physical)

  try {
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())
      return path

    const native = realpathSync.native(physical)
    const spelled = basename(native)

    if (
      name !== spelled &&
      name.toLowerCase() === spelled.toLowerCase() &&
      dirname(native) === realpathSync.native(parent)
    )
      return join(parent, spelled)
  } catch (error) {
    if (!isUnresolvable(error)) throw error
  }

  return physical
}
