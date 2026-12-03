import { basename, dirname, join } from 'node:path'
import { type DiskCase, diskCase, fileIdentity } from '../../files/index.ts'
import { tryPhysicalAlias } from '../path-forms.ts'

export function physical(path: string): string {
  const parent = dirname(path)

  return (
    tryPhysicalAlias(path) ??
    join(tryPhysicalAlias(parent) ?? parent, basename(path))
  )
}

export function tryIdentity(path: string): string | undefined {
  try {
    return fileIdentity(path)
  } catch {
    return undefined
  }
}

export function hasDeniedIdentity(
  path: string,
  deniedIdentities?: ReadonlySet<string>,
): boolean {
  if (!deniedIdentities || deniedIdentities.size === 0) return false

  const identity = tryIdentity(path)

  return identity !== undefined && deniedIdentities.has(identity)
}

// Fold only ASCII A-Z so non-ASCII characters such as the Kelvin sign
// (U+212A) never match ASCII letters that NTFS keeps apart.
export function asciiLower(text: string): string {
  return text.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
}

// Whether two paths refer to the same folder on disk by physical path,
// folder case rule, or filesystem identity. Checks ASCII-folded basenames
// before calling diskCase so unrelated names never list the parent folder.
export function sameDiskFolder(
  first: string,
  second: string,
  folderCase: (dir: string) => DiskCase = diskCase,
): boolean {
  const firstPhysical = physical(first)
  const secondPhysical = physical(second)

  if (firstPhysical === secondPhysical) return true

  const firstBase = basename(firstPhysical)
  const secondBase = basename(secondPhysical)

  if (
    firstBase !== secondBase &&
    asciiLower(firstBase) === asciiLower(secondBase)
  ) {
    const parent = physical(dirname(firstPhysical))

    if (
      parent === physical(dirname(secondPhysical)) &&
      folderCase(parent) !== 'sensitive'
    )
      return true
  }

  const firstIdentity = tryIdentity(firstPhysical)

  return (
    firstIdentity !== undefined && firstIdentity === tryIdentity(secondPhysical)
  )
}
