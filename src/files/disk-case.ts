import { join } from 'node:path'
import { type Dirent, readdirSync } from 'node:fs'
import { tryPhysicalPath } from './paths.ts'
import { fileIdentity } from './file-identity.ts'

export type DiskCase = 'sensitive' | 'resolved' | 'kept'

// How the disk that holds folder treats case: "sensitive", or for a disk
// that ignores case, whether resolving a path gives the disk's spelling
// ("resolved", as on macOS) or keeps the one given ("kept", as on Windows).
// Atlas looks up an entry of the folder under its name with the letters'
// case swapped. A project root holds atlas.json, so an entry with a letter
// exists even when the folder's own name has none, as in 2024. A link, even
// a dangling one, names the same thing in both spellings, so it is no probe.
// Without a readable probe or a resolved path, Windows counts as "kept", so
// doctor reads the folder entries there. Tests pass the platform.
export function diskCase(
  folder: string,
  platform: NodeJS.Platform = process.platform,
): DiskCase {
  const unknown = platform === 'win32' ? 'kept' : 'sensitive'
  let entries: Dirent[]

  try {
    entries = readdirSync(folder, { withFileTypes: true })
  } catch {
    return unknown
  }

  const probe = entries.find(
    (entry) => !entry.isSymbolicLink() && swapCase(entry.name) !== entry.name,
  )

  if (probe === undefined) return unknown

  const entry = join(folder, probe.name)
  const swapped = join(folder, swapCase(probe.name))

  // Atlas may not read the probe's attributes, as under an ACL that denies
  // them, and the platform may not give its identity. Doctor only compares
  // paths with the rule, so such a probe leaves the rule unknown.
  try {
    const identity = fileIdentity(entry)

    if (identity === undefined) return unknown
    if (fileIdentity(swapped) !== identity) return 'sensitive'

    const resolved = tryPhysicalPath(entry)

    return resolved !== undefined && tryPhysicalPath(swapped) === resolved
      ? 'resolved'
      : 'kept'
  } catch {
    return unknown
  }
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
