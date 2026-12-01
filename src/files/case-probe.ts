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
// letter, or the entry cannot be looked up. Every disk that folds case folds
// ASCII letters, while a disk can keep other letters apart that JavaScript
// maps, such as ı and I or ß and SS. So the probe swaps only ASCII letters.
// It prefers an entry that is not a link, so a caller can resolve it, and
// falls back to a link, which lstat reads as itself in both spellings.
export function folderCase(folder: string): FolderCase | undefined {
  let entry: string | undefined
  let link: string | undefined

  try {
    const entries = opendirSync(folder)

    try {
      for (let next = entries.readSync(); next; next = entries.readSync()) {
        if (!/[A-Za-z]/.test(next.name)) continue

        if (!next.isSymbolicLink()) {
          entry = next.name
          break
        }

        link ??= next.name
      }
    } finally {
      entries.closeSync()
    }
  } catch {
    return undefined
  }

  const probe = entry ?? link

  if (probe === undefined) return undefined

  const swapped = probe.replace(/[A-Za-z]/g, (letter) =>
    letter === letter.toLowerCase()
      ? letter.toUpperCase()
      : letter.toLowerCase(),
  )

  const folds = sameEntry(folder, probe, swapped)

  return folds === undefined
    ? undefined
    : { entry: probe, swapped, folds, link: entry === undefined }
}

// True when both spellings lead to one entry, false when only one exists or
// the folder lists both, and undefined when neither exists or Atlas cannot
// read them. Some file systems make up an inode number for each lookup, so
// two numbers prove two entries only when the folder lists both names.
export function sameEntry(folder: string, first: string, second: string) {
  try {
    const options = { bigint: true, throwIfNoEntry: false } as const
    const one = lstatSync(join(folder, first), options)
    const two = lstatSync(join(folder, second), options)

    if (one === undefined && two === undefined) return undefined
    if (one === undefined || two === undefined) return false
    if (one.dev === two.dev && one.ino === two.ino) return true

    const listed = readdirSync(folder)

    return !(listed.includes(first) && listed.includes(second))
  } catch {
    return undefined
  }
}
