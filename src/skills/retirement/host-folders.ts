import { type Dirent, accessSync, constants, readdirSync } from 'node:fs'
import { type Diagnostic } from '../../output/index.ts'
import {
  type PathValue,
  inside,
  stat,
  writePath,
  isAccessDenied,
  UnsafeDestination,
} from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { unresolvedMessage } from '../path-forms.ts'
import { errorCode } from '../link-walk.ts'

// The scans that read host skill folders, in the order doctor names them.
const scans = [
  'staging folders',
  'leftover skill copies',
  'duplicate skills',
] as const

export type FolderScan = (typeof scans)[number]

// The host skill folders that doctor scans for staging folders, leftover
// copies and duplicate skills. A folder that Atlas may list but not search,
// or may not list, can hold anything, so each scan skips it and doctor names
// it once, with the scans that skipped it.
export type HostFolders = {
  // The folder Atlas would write for a host skill folder and its entries,
  // or undefined when it is missing, unsafe to read or unreadable.
  read: (
    requested: string,
    scan: FolderScan,
  ) => { base: string; entries: Dirent[] } | undefined
  // Records a folder that a scan could not list or search, such as a host
  // folder in the duplicate scan, which follows links, or a subfolder inside
  // a host skill folder. folder is the resolved folder when the caller knows
  // it, so two spellings that reach one folder get one warning.
  skip: (requested: string, scan: FolderScan, folder?: string) => void
  // Records a host skill folder that Atlas cannot resolve by path, such as
  // a link whose target is too long, so doctor warns once when no route
  // diagnostic already explains that folder.
  unresolvable: (requested: string, code: string) => void
  // One warning for each folder that the scans skipped as unreadable or
  // unresolvable.
  unreadable: (
    label: (file: string) => string,
    explained?: ReadonlySet<string>,
  ) => Diagnostic[]
}

export function hostFolders(root: PathValue, scope: SkillScope): HostFolders {
  type Found = { base: string; entries: Dirent[] } | undefined
  const found = new Map<string, Found>()

  // The first spelling of each folder that Atlas cannot read and the scans
  // that skipped it, by the path it writes, so two spellings that reach one
  // folder get one warning.
  const denied = new Map<
    string,
    { requested: string; skipped: Set<FolderScan> }
  >()

  // The folder that each unreadable spelling reaches, by that spelling.
  const deniedFolders = new Map<string, string>()
  const unresolvableFolders = new Map<string, string>()

  function deny(requested: string, folder: string, scan: FolderScan) {
    const known = denied.get(folder) ?? { requested, skipped: new Set() }

    known.skipped.add(scan)
    denied.set(folder, known)
    deniedFolders.set(requested, folder)
  }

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
      if (errorCode(error) === 'ENAMETOOLONG') {
        unresolvableFolders.set(requested, 'ENAMETOOLONG')

        return undefined
      }

      if (!isAccessDenied(error)) throw error

      deniedFolders.set(requested, base ?? requested)

      return undefined
    }
  }

  return {
    read(requested, scan) {
      if (!found.has(requested)) found.set(requested, readFolder(requested))

      const folder = deniedFolders.get(requested)

      if (folder !== undefined) deny(requested, folder, scan)

      return found.get(requested)
    },

    skip(requested, scan, folder) {
      deny(
        requested,
        folder ?? deniedFolders.get(requested) ?? writtenFolder(requested),
        scan,
      )
    },

    unresolvable(requested, code) {
      if (!unresolvableFolders.has(requested))
        unresolvableFolders.set(requested, code)
    },

    unreadable: (label, explained) => [
      ...[...denied.values()].map(({ requested, skipped }) => ({
        ok: true,
        level: 'warn' as const,
        file: label(requested),
        message: `Atlas cannot list or search this folder. Doctor skipped it while scanning for ${listed(scans.filter((scan) => skipped.has(scan)))}.`,
      })),
      ...[...unresolvableFolders.entries()]
        .filter(
          ([requested]) =>
            !deniedFolders.has(requested) &&
            (!explained ||
              ![...explained].some((path) => inside(requested, path))),
        )
        .map(([requested, code]) => ({
          ok: true,
          level: 'warn' as const,
          file: label(requested),
          message: unresolvedMessage(requested, code),
        })),
    ],
  }

  // The path Atlas writes for a folder that a scan could not read, as
  // readFolder keys it, so each folder gets one warning.
  function writtenFolder(requested: string): string {
    try {
      return hostFolder(root, scope, requested) ?? requested
    } catch {
      return requested
    }
  }
}

// Whether Atlas lacks search access on folder. On Windows, accessSync ignores
// NTFS ACLs, so a subfolder that denies listing counts as one Atlas cannot
// search, as for host folders.
export function isUnsearchableFolder(folder: string): boolean {
  try {
    if (process.platform === 'win32') readdirSync(folder)
    else accessSync(folder, constants.X_OK)

    return false
  } catch (error) {
    return isAccessDenied(error)
  }
}

// Names joined as a sentence lists them: "a", "a and b", "a, b, and c".
function listed(names: readonly string[]): string {
  if (names.length < 3) return names.join(' and ')

  return `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`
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

    if (error instanceof UnsafeDestination || errorCode(error) === 'ENOTDIR')
      return undefined

    throw error
  }
}
