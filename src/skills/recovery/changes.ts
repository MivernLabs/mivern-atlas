import { join, relative } from 'node:path'
import { readdirSync } from 'node:fs'
import { stat, type FileChange } from '../../files/index.ts'
import { marker } from '../resources.ts'
import { previewInPlace } from '../install/index.ts'
import { type Recovery } from './recovery.ts'

// Recovery and retirement have already verified these trees. List only
// files that still exist, including any generated caches the plan removes.
export function copyFiles(directory: string): string[] {
  if (!stat(directory)?.isDirectory()) return []

  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)

    if (entry.isDirectory()) return copyFiles(path)

    return entry.isFile() ? [path] : []
  })
}

export function deletedFiles(directory: string): FileChange[] {
  return copyFiles(directory).map((path) => ({ path, action: 'delete' }))
}

export function recoveryChanges(
  entry: Recovery,
  selected: boolean,
): FileChange[] {
  const { record, staging, transaction, removal, backup, route } = entry
  const changes: FileChange[] = []
  const staged = join(staging, 'staged')
  const previous = join(staging, 'previous')

  if (removal?.action === 'restore-source') return changes

  // An adopted journal for a deselected skill stays until the selection is
  // available again. A published journal is finished even without a selection.
  if (!entry.adopted || selected)
    changes.push({ path: record, action: 'delete' })

  if (backup) {
    for (const file of copyFiles(backup)) {
      const path = join(route.destination, relative(backup, file))

      if (
        removal?.action !== 'keep' ||
        !removal.unmark ||
        path !== join(route.destination, marker)
      )
        changes.push({ path, action: 'create' })

      changes.push({ path: file, action: 'delete' })
    }
  }

  if (removal?.action === 'keep' && removal.unmark && !backup)
    changes.push({ path: join(route.destination, marker), action: 'delete' })

  if (removal?.action === 'finish') {
    if (stat(previous)) changes.push(...deletedFiles(previous))
    else if (!removal.leaves) changes.push(...deletedFiles(route.destination))
  }

  if (removal || entry.copied || transaction.identity === undefined)
    return changes

  if (entry.resume) changes.push(...previewInPlace(entry, staged))

  changes.push(...deletedFiles(staged))

  if (entry.published) changes.push(...deletedFiles(previous))

  return changes
}
