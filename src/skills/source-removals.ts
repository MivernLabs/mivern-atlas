import { dirname } from 'node:path'
import { type PathValue, tryPhysicalPath } from '../files/index.ts'
import { type CommandScope } from '../output/index.ts'
import { type migrateSkillState } from './state/index.ts'
import { type BlockedRemovalRestore, type Recovery } from './recovery/index.ts'
import { type SourceFolders } from './source-holders.ts'
import { unpinnedCopyPaths } from './sync/index.ts'

// The staging folders whose removal would delete a skill source, and the
// copies doctor already reports through a journal or a source holder.
export function sourceRemovalCopies(options: {
  root: PathValue
  command: CommandScope
  state: ReturnType<typeof migrateSkillState>
  sources: SourceFolders
  recoveries: readonly Recovery[]
  blockedRestores: ReadonlyMap<string, BlockedRemovalRestore>
  stoppedCopies: ReadonlySet<string>
}) {
  const {
    root,
    command,
    state,
    sources,
    recoveries,
    blockedRestores,
    stoppedCopies,
  } = options

  const holders = unpinnedCopyPaths({
    root,
    command,
    state,
    sources,
    recoveries,
    blockedRestores,
  })

  const sourceRemovals = new Map<string, 'lock' | 'removal'>()
  const reportedCopies = new Set(stoppedCopies)

  for (const holder of holders.values()) {
    if (holder.removal !== undefined) {
      sourceRemovals.set(dirname(holder.path), 'lock')

      if (holder.removal.destinationPresent)
        reportedCopies.add(holder.removal.destination)
    }
  }

  for (const recovery of recoveries) {
    const { removal, route } = recovery

    // The journal already says why the copy at this path stays.
    if (
      removal?.action === 'keep' ||
      removal?.action === 'drop' ||
      (removal?.action === 'finish' && removal.leaves)
    ) {
      reportedCopies.add(
        tryPhysicalPath(route.destination) ?? route.destination,
      )

      reportedCopies.add(route.destination)
    }

    if (removal?.action === 'restore-source' && removal.sources.length === 0) {
      sourceRemovals.set(recovery.staging, 'removal')

      if (removal.destinationPresent) reportedCopies.add(route.destination)
    }
  }

  return { holders, sourceRemovals, reportedCopies }
}
