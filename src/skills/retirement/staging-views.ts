import { join, dirname, relative } from 'node:path'
import { type PathValue } from '../../files/index.ts'
import { stagingPrefix, legacyStagingPrefix } from '../transactions/index.ts'
import { type HostFolders } from './host-folders.ts'
import { linkAlong } from './staging-targets.ts'

// One spelling that reaches a staging folder: the path in the spelling
// doctor scans, the same path under the resolved root, as journals record
// paths, and whether a link along it leads elsewhere.
export type StagingView = {
  requested: string
  recorded: string
  linked: boolean
}

// A staging-named folder and every spelling that reaches it.
export type StagingFolder = { folder: string; found: StagingView[] }

// Each staging-named folder in the host skill folders and the folders above
// them, by key of its path. key compares paths by the disk's case rule when
// doctor matches journals to these folders. A linked host folder can reach
// the same folder as another host folder, so a folder keeps every spelling,
// and doctor checks each one before it calls a folder unrecorded.
export function stagingFolders(options: {
  root: PathValue
  bases: string[]
  folders: HostFolders
  key: (path: string) => string
}): Map<string, StagingFolder> {
  const { root, bases, folders, key } = options
  const views = new Map<string, StagingFolder>()
  const scanned = new Set<string>()

  const locations = [
    ...bases.map((base) => ({ base, prefix: stagingPrefix })),
    ...[...new Set(bases.map(dirname))].flatMap((base) => [
      { base, prefix: legacyStagingPrefix },
      { base, prefix: stagingPrefix },
    ]),
  ]

  for (const { base: requested, prefix } of locations) {
    const location = JSON.stringify([requested, prefix])

    if (scanned.has(location)) continue

    scanned.add(location)
    const read = folders.read(requested, 'staging folders')

    if (read === undefined) continue

    const recordedBase = join(root.resolved, relative(root.written, requested))
    const linked = throughLink(root, recordedBase)

    for (const entry of read.entries) {
      if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue

      const folder = join(read.base, entry.name)

      const view = {
        requested: join(requested, entry.name),
        recorded: join(recordedBase, entry.name),
        linked,
      }

      const known = views.get(key(folder))

      if (!known) views.set(key(folder), { folder, found: [view] })
      else if (!known.found.some((each) => each.requested === view.requested))
        known.found.push(view)
    }
  }

  return views
}

// Whether a link at path, or in a folder above it below the scope folder,
// leads elsewhere. A path that Atlas cannot read counts as one that does.
// Comparing the path with its physical path would also count a folder that
// the disk spells in another letter case.
export function throughLink(root: PathValue, path: string): boolean {
  try {
    return linkAlong(root.resolved, path)
  } catch {
    return true
  }
}
