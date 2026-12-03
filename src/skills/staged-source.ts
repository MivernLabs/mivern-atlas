import { join } from 'node:path'
import { inside, tryPhysicalPath } from '../files/index.ts'
import { type Recovery } from './recovery/index.ts'
import { type StagedSource } from './unpinned-sources.ts'

export function stagedRemovalSource(
  recovery: Recovery,
): StagedSource | undefined {
  const { transaction, route, staging, removal, backup } = recovery

  if (!transaction.removal) return undefined

  return {
    previous: backup ?? join(staging, 'previous'),
    destination: route.destination,
    destinationPresent:
      removal?.action === 'restore-source' && removal.destinationPresent,
    complete: removal?.action === 'keep' && backup !== undefined,
  }
}

export function containsSourceFolder(
  destination: string,
  folder: string,
): boolean {
  return inside(
    tryPhysicalPath(destination) ?? destination,
    tryPhysicalPath(folder) ?? folder,
  )
}

export function findStagedSource(
  folder: string,
  recoveries: readonly Recovery[],
): StagedSource | undefined {
  for (const recovery of recoveries) {
    const source = stagedRemovalSource(recovery)

    if (
      source !== undefined &&
      (source.complete || recovery.removal?.action === 'restore-source') &&
      containsSourceFolder(source.destination, folder)
    ) {
      return source
    }
  }
}
