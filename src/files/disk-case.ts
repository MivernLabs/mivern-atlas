import { join } from 'node:path'
import { readdirSync } from 'node:fs'
import { tryPhysicalPath } from './paths.ts'
import { fileIdentity } from './file-identity.ts'

export type DiskCase = 'sensitive' | 'resolved' | 'kept'

// One entry of a folder listing: its name and whether it is a link.
type ListedEntry = { readonly name: string; readonly link: boolean }

// How the folder treats case: "sensitive", or for a folder that ignores
// case, whether resolving a path gives the disk's spelling ("resolved", as
// on macOS) or keeps the one given ("kept", as on Windows). NTFS and Linux
// casefold set the rule for each folder, so a folder's rule says nothing
// about the folders above or below it. A listing that holds a name in both
// cases proves that the folder reads case. Otherwise Atlas looks up an
// entry under its name with the letters' case swapped. A project root holds
// atlas.json, so an entry with a letter exists even when the folder's own
// name has none, as in 2024. A link, even a dangling one, names the same
// thing in both spellings, so it is no probe. Without a readable probe or a
// resolved path, Windows counts as "kept", so doctor reads the folder
// entries there. Tests pass the platform and the listing.
export function diskCase(
  folder: string,
  platform: NodeJS.Platform = process.platform,
  list: (folder: string) => readonly ListedEntry[] = listFolder,
): DiskCase {
  let entries: readonly ListedEntry[]

  try {
    entries = list(folder)
  } catch {
    return unknownCase(platform)
  }

  const rule = probedCase(folder, entries)

  return rule === undefined ? unknownCase(platform) : rule
}

function listFolder(folder: string): ListedEntry[] {
  return readdirSync(folder, { withFileTypes: true }).map((entry) => ({
    name: entry.name,
    link: entry.isSymbolicLink(),
  }))
}

function unknownCase(platform: NodeJS.Platform): DiskCase {
  return platform === 'win32' ? 'kept' : 'sensitive'
}

// What the entries of folder give: a rule, or undefined when the folder
// gives no probe or Atlas may not read the probe.
function probedCase(
  folder: string,
  entries: readonly ListedEntry[],
): DiskCase | undefined {
  const names = new Set(entries.map(({ name }) => name))
  const swappable = entries.filter(({ name }) => swapsCase(name))

  // Two hard links whose names differ only in case share one identity, so
  // the pair alone decides the rule, whatever the identities say.
  if (swappable.some(({ name }) => names.has(swapCase(name))))
    return 'sensitive'

  // A probe's swapped name is not in the listing, so the lookup reaches
  // either nothing or the probe itself. Atlas may not read a probe's
  // attributes, as under an ACL that denies them, a probe can vanish after
  // the listing, and the platform may not give an identity. Doctor only
  // compares paths with the rule, so Atlas tries the next probe, and a
  // folder without a readable probe leaves the rule unknown.
  for (const { name, link } of swappable) {
    if (link) continue

    const rule = entryCase(join(folder, name), join(folder, swapCase(name)))

    if (rule !== undefined) return rule
  }

  return undefined
}

// The rule that looking entry up as swapped gives, or undefined when Atlas
// cannot read entry's identity.
function entryCase(entry: string, swapped: string): DiskCase | undefined {
  try {
    const identity = fileIdentity(entry)

    if (identity === undefined) return undefined
    if (fileIdentity(swapped) !== identity) return 'sensitive'

    const resolved = tryPhysicalPath(entry)

    return resolved !== undefined && tryPhysicalPath(swapped) === resolved
      ? 'resolved'
      : 'kept'
  } catch {
    return undefined
  }
}

// Whether name has a letter and swapping its case twice gives it back. A
// letter such as the dotless i swaps to a letter that swaps to another one,
// and a disk that ignores case can hold both spellings, so such a name
// proves nothing.
function swapsCase(name: string): boolean {
  const swapped = swapCase(name)

  return swapped !== name && swapCase(swapped) === name
}

function swapCase(name: string): string {
  return [...name]
    .map((letter) =>
      letter === letter.toLowerCase()
        ? letter.toUpperCase()
        : letter.toLowerCase(),
    )
    .join('')
}

// A key that compares paths as the disk does: the path itself on a disk
// that reads case, and the path in lower case on a disk that ignores case.
// A path can reach a disk other than the one Atlas probed through a link,
// so a key compares paths for advice and never guards a write.
export function casePathKey(rule: DiskCase): (path: string) => string {
  return rule === 'sensitive' ? (path) => path : (path) => path.toLowerCase()
}
