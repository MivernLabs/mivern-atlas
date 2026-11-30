import { type Dirent, accessSync, constants, readdirSync } from 'node:fs'
import { type Diagnostic } from '../../project/index.ts'
import {
  type PathValue,
  stat,
  writePath,
  isAccessDenied,
  UnsafeDestination,
} from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'

// The host skill folders that doctor scans for staging folders and leftover
// copies. A folder that Atlas may list but not search, or may not list, can
// hold anything, so both scans skip it and doctor names it once.
export type HostFolders = {
  // The folder Atlas would write for a host skill folder and its entries,
  // or undefined when it is missing, unsafe to read or unreadable.
  read: (requested: string) => { base: string; entries: Dirent[] } | undefined
  // One warning for each folder that the scans skipped as unreadable.
  unreadable: (label: (file: string) => string) => Diagnostic[]
}

export function hostFolders(root: PathValue, scope: SkillScope): HostFolders {
  type Found = { base: string; entries: Dirent[] } | undefined
  const found = new Map<string, Found>()

  // The first spelling of each folder that Atlas cannot read, by the path
  // it writes, so two spellings that reach one folder get one warning.
  const denied = new Map<string, string>()

  function readFolder(requested: string): Found {
    let base

    try {
      base = hostFolder(root, scope, requested)

      if (base === undefined) return undefined

      const entries = readdirSync(base, { withFileTypes: true })

      // Listing a folder needs read access, and looking up an entry needs
      // search access. Atlas asks the folder itself, because an entry's own
      // permissions can deny reading its attributes.
      accessSync(base, constants.X_OK)

      return { base, entries }
    } catch (error) {
      if (!isAccessDenied(error)) throw error

      const folder = base ?? requested

      if (!denied.has(folder)) denied.set(folder, requested)

      return undefined
    }
  }

  return {
    read(requested) {
      if (!found.has(requested)) found.set(requested, readFolder(requested))

      return found.get(requested)
    },

    unreadable: (label) =>
      [...denied.values()].map((requested) => ({
        ok: true,
        level: 'warn',
        file: label(requested),
        message:
          'Atlas cannot list or search this folder. Doctor skipped it while scanning for staging folders, leftover skill copies, and duplicate skills.',
      })),
  }
}

// The folder Atlas would write for a host skill folder, or undefined when it
// is missing or unsafe to read. Throws the access error for a folder that
// Atlas may not resolve.
function hostFolder(
  root: PathValue,
  scope: SkillScope,
  requested: string,
): string | undefined {
  try {
    const base = writePath(root, requested, scope === 'user')

    return stat(base)?.isDirectory() ? base : undefined
  } catch (error) {
    // A personal host folder that Atlas may not resolve because it lacks
    // access counts as one it cannot read, so doctor names it.
    if (error instanceof UnsafeDestination && isAccessDenied(error.cause))
      throw error.cause

    if (
      error instanceof UnsafeDestination ||
      (error as NodeJS.ErrnoException).code === 'ENOTDIR'
    )
      return undefined

    throw error
  }
}
