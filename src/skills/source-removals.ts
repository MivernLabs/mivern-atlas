import { dirname } from 'node:path'
import { type PathValue } from '../files/index.ts'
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
    if (
      recovery.removal?.action === 'restore-source' &&
      recovery.removal.sources.length === 0
    ) {
      sourceRemovals.set(recovery.staging, 'removal')

      if (recovery.removal.destinationPresent)
        reportedCopies.add(recovery.route.destination)
    }
  }

  return { holders, sourceRemovals, reportedCopies }
}
