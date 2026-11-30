import { join, dirname } from 'node:path'
import { type Dirent, readdirSync, statSync } from 'node:fs'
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
  const rule = probedCase(folder)

  return rule === undefined || rule === 'failed' ? unknownCase(platform) : rule
}

// The case rule for each folder, read once for each volume. A folder that
// Atlas cannot list, or whose entries have no letter in their names, as in
// 2024, takes the rule of the nearest folder above it on the same volume.
// So every folder on one volume gets one rule, and a host folder on another
// volume gets the rule of its own volume. The rule stays unknown when Atlas
// cannot read the volume, when it may not read the first probe it finds,
// and when no folder up to the volume's top gives a probe.
export function volumeCase(
  platform: NodeJS.Platform = process.platform,
): (folder: string) => DiskCase {
  const rules = new Map<number, DiskCase>()

  return (folder) => {
    const physical = tryPhysicalPath(folder) ?? folder
    const volume = volumeOf(physical)

    if (volume === undefined) return unknownCase(platform)

    const known = rules.get(volume)

    if (known !== undefined) return known

    const probed = volumeProbe(physical, volume)

    const rule =
      probed === undefined || probed === 'failed'
        ? unknownCase(platform)
        : probed

    rules.set(volume, rule)

    return rule
  }
}

// What the first probe at or above folder on volume gives.
function volumeProbe(folder: string, volume: number): Probe {
  for (let current = folder; volumeOf(current) === volume;) {
    const rule = probedCase(current)

    if (rule !== undefined) return rule
    if (dirname(current) === current) return undefined

    current = dirname(current)
  }

  return undefined
}

function volumeOf(path: string): number | undefined {
  try {
    return statSync(path).dev
  } catch {
    return undefined
  }
}

function unknownCase(platform: NodeJS.Platform): DiskCase {
  return platform === 'win32' ? 'kept' : 'sensitive'
}

// What a probe entry of folder gives: a rule, failed when Atlas may not read
// the probe, or undefined when the folder gives no probe.
type Probe = DiskCase | 'failed' | undefined

function probedCase(folder: string): Probe {
  let entries: Dirent[]

  try {
    entries = readdirSync(folder, { withFileTypes: true })
  } catch {
    return undefined
  }

  const probe = entries.find(
    (entry) => !entry.isSymbolicLink() && swapCase(entry.name) !== entry.name,
  )

  if (probe === undefined) return undefined

  const entry = join(folder, probe.name)
  const swapped = join(folder, swapCase(probe.name))

  // Atlas may not read the probe's attributes, as under an ACL that denies
  // them, and the platform may not give its identity. Doctor only compares
  // paths with the rule, so such a probe leaves the rule unknown.
  try {
    const identity = fileIdentity(entry)

    if (identity === undefined) return 'failed'
    if (fileIdentity(swapped) !== identity) return 'sensitive'

    const resolved = tryPhysicalPath(entry)

    return resolved !== undefined && tryPhysicalPath(swapped) === resolved
      ? 'resolved'
      : 'kept'
  } catch {
    return 'failed'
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
