import { lstatSync, opendirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// How a folder looks names up, read from one of its entries: the entry,
// its name with ASCII letters in the other case, whether both spellings find
// it, and whether the entry is a link.
export type FolderCase = {
  readonly entry: string
  readonly swapped: string
  readonly folds: boolean
  readonly link: boolean
}

// Probes whether folder folds case, or returns undefined when Atlas cannot
// tell: the folder cannot be read, holds no entry whose name has an ASCII
// letter, or no such entry can be looked up. Every disk that folds case
// folds ASCII letters, while a disk can keep other letters apart that
// JavaScript maps, such as ı and I or ß and SS. So the probe swaps only
// ASCII letters. It prefers an entry that is not a link, so a caller can
// resolve it, and falls back to a link, which lstat reads as itself in both
// spellings. Atlas may not read an entry's attributes, as under an ACL that
// denies them, and an entry can vanish after the listing, so the probe then
// tries the next entry.
export function folderCase(folder: string): FolderCase | undefined {
  let link: string | undefined

  try {
    const entries = opendirSync(folder)

    try {
      for (let next = entries.readSync(); next; next = entries.readSync()) {
        if (!/[A-Za-z]/.test(next.name)) continue

        if (next.isSymbolicLink()) {
          link ??= next.name
          continue
        }

        const probe = probeEntry(folder, next.name, false)

        if (probe !== undefined) return probe
      }
    } finally {
      entries.closeSync()
    }
  } catch {
    return undefined
  }

  return link === undefined ? undefined : probeEntry(folder, link, true)
}

function probeEntry(
  folder: string,
  entry: string,
  link: boolean,
): FolderCase | undefined {
  const swapped = entry.replace(/[A-Za-z]/g, (letter) =>
    letter === letter.toLowerCase()
      ? letter.toUpperCase()
      : letter.toLowerCase(),
  )

  const folds = sameEntry(folder, entry, swapped)

  return folds === undefined ? undefined : { entry, swapped, folds, link }
}

// True when both spellings lead to one entry, false when only one exists or
// the folder lists both, and undefined when neither exists or Atlas cannot
// read them. A folder that lists both names holds two entries, even when
// they are hard links to one file with one inode. Some file systems make up
// an inode number for each lookup, so different numbers prove nothing
// either. Only the listing tells two entries apart.
export function sameEntry(folder: string, first: string, second: string) {
  try {
    const one = lstatSync(join(folder, first), { throwIfNoEntry: false })
    const two = lstatSync(join(folder, second), { throwIfNoEntry: false })

    if (one === undefined && two === undefined) return undefined
    if (one === undefined || two === undefined) return false

    const listed = readdirSync(folder)

    return !(listed.includes(first) && listed.includes(second))
  } catch {
    return undefined
  }
}
