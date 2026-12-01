import { lstatSync, opendirSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, parse, resolve, sep } from 'node:path'

export type Overlaps = (first: string, second: string) => boolean

// Whether a lookup in folder finds first and second as one entry.
export type FoldsCase = (
  folder: string,
  first: string,
  second: string,
) => boolean

// Builds the check whether one path equals or lies inside the other. Names
// that differ only in case or Unicode form match where the folder that looks
// them up treats them as one entry, and also where Atlas cannot tell, so an
// overlap never passes on a disk that folds case. Every system can hold such
// a folder: macOS and Windows by default, and Linux on vfat, exFAT, CIFS,
// WSL's /mnt/c or an ext4 folder with the casefold attribute. Each check
// keeps what the disk answered, so a plan asks once for each folder and pair
// of names. Tests pass their own foldsCase.
export function overlapCheck(foldsCase: FoldsCase = diskFoldsCase()): Overlaps {
  const answers = new Map<string, boolean>()

  const oneEntry = (folder: string, first: string, second: string) => {
    const key = [folder, first, second].join('\0')
    const known = answers.get(key)

    if (known !== undefined) return known

    const answer = foldsCase(folder, first, second)
    answers.set(key, answer)

    return answer
  }

  const nests = (parent: string, child: string) => {
    const outer = names(parent)
    const inner = names(child)

    if (outer.length > inner.length) return false

    for (const [index, name] of outer.entries()) {
      const other = inner[index]!

      if (name === other) continue
      if (caseKey(name) !== caseKey(other)) return false

      // Windows reads a drive letter or a share name in any case.
      if (index === 0) continue

      if (!oneEntry(join(...outer.slice(0, index)), name, other)) return false
    }

    return true
  }

  return (first, second) => nests(first, second) || nests(second, first)
}

function names(path: string): string[] {
  const absolute = resolve(path)
  const { root } = parse(absolute)

  return [root, ...absolute.slice(root.length).split(sep).filter(Boolean)]
}

// A key that matches every pair a disk may fold, such as ß, ẞ and SS, ſ and
// s, or a name in NFC and NFD. The disk then decides.
function caseKey(name: string) {
  return name
    .normalize('NFC')
    .toLowerCase()
    .toUpperCase()
    .toLowerCase()
    .normalize('NFC')
}

// The disk's answer, with the probe of each folder kept for one check.
function diskFoldsCase(): FoldsCase {
  const probes = new Map<string, boolean>()

  return (folder, first, second) => foldsCase(folder, first, second, probes)
}

// Whether a lookup in folder finds first and second as one entry. Atlas
// compares both spellings when either exists. Otherwise it asks the same of
// another entry in the deepest folder that exists, where a missing folder
// would be created.
function foldsCase(
  folder: string,
  first: string,
  second: string,
  probes: Map<string, boolean>,
): boolean {
  const direct = sameEntry(folder, first, second)

  if (direct !== undefined) return direct

  // APFS and HFS+ read a name in any Unicode form, even where they keep case,
  // while NTFS keeps NFC and NFD apart. With neither name on disk, the ASCII
  // probe cannot tell, so two forms of one name count as one path.
  if (first.normalize('NFD') === second.normalize('NFD')) return true

  const existing = existingFolder(folder)

  if (existing === undefined) return true

  const known = probes.get(existing)

  if (known !== undefined) return known

  const answer = folderFoldsCase(existing)
  probes.set(existing, answer)

  return answer
}

// Every disk that folds case folds ASCII letters, while a disk can keep
// other letters apart that JavaScript maps, such as ı and I or ß and SS. So
// the probe swaps only ASCII letters, and a folder without such an entry
// counts as one that folds case.
function folderFoldsCase(folder: string): boolean {
  let probe: string | undefined

  try {
    const entries = opendirSync(folder)

    try {
      for (let entry = entries.readSync(); entry; entry = entries.readSync()) {
        if (!/[A-Za-z]/.test(entry.name)) continue

        probe = entry.name
        break
      }
    } finally {
      entries.closeSync()
    }
  } catch {
    return true
  }

  if (probe === undefined) return true

  const swapped = probe.replace(/[A-Za-z]/g, (letter) =>
    letter === letter.toLowerCase()
      ? letter.toUpperCase()
      : letter.toLowerCase(),
  )

  return sameEntry(folder, probe, swapped) ?? true
}

// True when both spellings lead to one entry, false when only one exists or
// the folder lists both, and undefined when neither exists or Atlas cannot
// read them. Some file systems make up an inode number for each lookup, so
// two numbers prove two entries only when the folder lists both names.
function sameEntry(folder: string, first: string, second: string) {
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
