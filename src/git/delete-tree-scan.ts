import { basename, join } from 'node:path'
import { type Stats, lstatSync, readdirSync } from 'node:fs'

// Whether a .git entry lies below path. The search stops after a bounded
// number of entries, which skill copies stay far below.
export function holdsRepository(path: string): boolean {
  return findBelow(path, (entry) => basename(entry) === '.git') !== undefined
}

// The links below path, or "unknown" when the search stopped before it read
// every entry. The search does not enter a link, so deleting these links
// leaves the folder without any.
export function linksBelow(path: string, limit?: number): string[] | 'unknown' {
  const links: string[] = []

  const searched = findBelow(
    path,
    (entry, info) => {
      if (info?.isSymbolicLink()) links.push(entry)

      return false
    },
    limit,
  )

  return searched === 'unknown' ? 'unknown' : links
}

// The first entry a search found, undefined when there is none, or
// "unknown" when the search stopped before it read every entry.
type Found = string | 'unknown' | undefined

// The first entry below path that found accepts. The search does not follow
// links and stops after a bounded number of entries. A skill copy stays far
// below that bound, but a folder the user changed may not. A folder it cannot
// read may hold anything, so the search then counts as stopped too.
function findBelow(
  path: string,
  found: (entry: string, info: Stats | undefined) => boolean,
  limit = 100_000,
): Found {
  const pending = [path]
  let seen = 0

  while (pending.length > 0) {
    if (seen >= limit) return 'unknown'

    const folder = pending.pop()!
    let names: string[]

    try {
      names = readdirSync(folder)
    } catch {
      return 'unknown'
    }

    for (const name of names) {
      const entry = join(folder, name)
      const info = lstatSync(entry, { throwIfNoEntry: false })
      seen++

      if (found(entry, info)) return entry
      if (info?.isDirectory()) pending.push(entry)
    }
  }
}
