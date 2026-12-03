import { readdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathLinkStatus, stat } from '../files/index.ts'
import { type OutputPart } from '../output/index.ts'

// Whether recovery removes the folder at the staging path of a journal
// whose staging folder it cannot show it created. rmdir removes only an
// empty folder, and a folder above the staging path that leads through a
// link may lead to a folder of the user's, so such a folder stays.
export function removableStaging(path: string): boolean {
  return unprovenStaging(path) === 'empty'
}

export type UnprovenStaging =
  | 'absent'
  | 'linked'
  | 'unreadable'
  | 'empty'
  | 'nonempty'
  | 'file'
  | 'link'
  | 'entry'

// Inspect the entry without following a link at the staging path. A link
// above it may lead to the user's files, so Atlas does not list that folder.
export function unprovenStaging(path: string): UnprovenStaging {
  const parent = pathLinkStatus(dirname(path))

  try {
    const entry = stat(path)

    if (!entry) return 'absent'
    if (parent !== 'plain') return parent
    if (entry.isSymbolicLink()) return 'link'
    if (entry.isFile()) return 'file'
    if (!entry.isDirectory()) return 'entry'

    return readdirSync(path).length === 0 ? 'empty' : 'nonempty'
  } catch {
    return parent === 'linked' ? 'linked' : 'unreadable'
  }
}

// Why Atlas cannot inspect the staging entry.
export function unprovenStagingAdvice(
  found: UnprovenStaging,
): OutputPart[] | undefined {
  if (found === 'linked') return linkedStagingAdvice
  if (found === 'unreadable') return unreadableStagingAdvice
}

// The advice for such a staging folder when a folder above it leads
// through a link.
export const linkedStagingAdvice: OutputPart[] = [
  '\nIts path leads through a link, so Atlas gives no command that deletes it.',
]

export const unreadableStagingAdvice: OutputPart[] = [
  '\nAtlas cannot read what it holds, so Atlas gives no command that deletes it.',
]
