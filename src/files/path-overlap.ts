import { lstatSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, parse, resolve, sep } from 'node:path'

// macOS and Windows fold case by default, but a case-sensitive APFS volume or
// an NTFS folder with case sensitivity on keeps Copies and copies apart.
const folding = process.platform === 'darwin' || process.platform === 'win32'

// Whether one path equals or lies inside the other. Names that differ only in
// case match where the folder that looks them up folds case, and also where
// Atlas cannot tell, so an overlap never passes on a disk that folds case.
export function overlaps(first: string, second: string): boolean {
  return nests(first, second) || nests(second, first)
}

function nests(parent: string, child: string): boolean {
  const outer = names(parent)
  const inner = names(child)

  if (outer.length > inner.length) return false

  for (const [index, name] of outer.entries()) {
    const other = inner[index]!

    if (name === other) continue
    if (!folding || name.toLowerCase() !== other.toLowerCase()) return false

    // Windows reads a drive letter or a share name in any case.
    if (index === 0) continue

    const folder = join(...outer.slice(0, index))

    if (!foldsCase(folder, name, other)) return false
  }

  return true
}

function names(path: string): string[] {
  const absolute = resolve(path)
  const { root } = parse(absolute)

  return [root, ...absolute.slice(root.length).split(sep).filter(Boolean)]
}

// Whether a lookup in folder finds first and second as one entry. Atlas
// compares the identities of both spellings when either exists. Otherwise it
// asks the same of another entry in the deepest folder that exists, where a
// missing folder would be created.
function foldsCase(folder: string, first: string, second: string): boolean {
  const direct = sameEntry(folder, first, second)

  if (direct !== undefined) return direct

  const existing = existingFolder(folder)

  if (existing === undefined) return true

  let entries: string[]

  try {
    entries = readdirSync(existing)
  } catch {
    return true
  }

  const cased = entries.find((name) => swapCase(name) !== name)

  if (cased === undefined) return true

  const swapped = swapCase(cased)

  if (entries.includes(swapped)) return false

  return sameEntry(existing, cased, swapped) ?? true
}

// True when both spellings lead to one entry, false when only one exists or
// they lead to two, and undefined when neither exists or Atlas cannot read
// them.
function sameEntry(folder: string, first: string, second: string) {
  try {
    const one = lstatSync(join(folder, first), {
      bigint: true,
      throwIfNoEntry: false,
    })

    const two = lstatSync(join(folder, second), {
      bigint: true,
      throwIfNoEntry: false,
    })

    if (one === undefined && two === undefined) return undefined
    if (one === undefined || two === undefined) return false

    return one.dev === two.dev && one.ino === two.ino
  } catch {
    return undefined
  }
}

// The deepest folder at or above path. A path below a file or a missing
// folder can only be created in the folder above it.
function existingFolder(path: string): string | undefined {
  for (let folder = path; ; folder = dirname(folder)) {
    try {
      if (statSync(folder, { throwIfNoEntry: false })?.isDirectory())
        return folder
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOTDIR') return undefined
    }

    if (dirname(folder) === folder) return undefined
  }
}

function swapCase(name: string) {
  return [...name]
    .map((letter) =>
      letter === letter.toLowerCase()
        ? letter.toUpperCase()
        : letter.toLowerCase(),
    )
    .join('')
}
