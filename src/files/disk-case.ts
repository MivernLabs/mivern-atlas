import { join } from 'node:path'
import { tryPhysicalPath } from './paths.ts'
import { folderCase } from './case-probe.ts'

export type DiskCase = 'sensitive' | 'resolved' | 'kept'

// How the folder treats case: "sensitive", or for a folder that ignores
// case, whether resolving a path gives the disk's spelling ("resolved", as
// on macOS) or keeps the one given ("kept", as on Windows). NTFS and Linux
// casefold set the rule for each folder, so a folder's rule says nothing
// about the folders above or below it. The shared probe looks up an entry
// of the folder with its ASCII letters in the other case. A project root
// holds atlas.json, so such an entry exists even when the folder's own name
// has none, as in 2024. Without an answer, or with only a link to probe,
// Windows counts as "kept", so doctor reads the folder entries there. Tests
// pass the platform.
export function diskCase(
  folder: string,
  platform: NodeJS.Platform = process.platform,
): DiskCase {
  const probe = folderCase(folder)

  // A link names no folder whose spelling a resolved path could show.
  if (probe === undefined || probe.link)
    return platform === 'win32' ? 'kept' : 'sensitive'
  if (!probe.folds) return 'sensitive'

  const resolved = tryPhysicalPath(join(folder, probe.entry))

  return resolved !== undefined &&
    tryPhysicalPath(join(folder, probe.swapped)) === resolved
    ? 'resolved'
    : 'kept'
}

// A key that compares paths as the disk does: the path itself on a disk
// that reads case, and the path in lower case on a disk that ignores case.
// A path can reach a disk other than the one Atlas probed through a link,
// so a key compares paths for advice and never guards a write.
export function casePathKey(rule: DiskCase): (path: string) => string {
  return rule === 'sensitive' ? (path) => path : (path) => path.toLowerCase()
}
