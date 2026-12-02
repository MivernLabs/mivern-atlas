import { dirname, join, relative, sep } from 'node:path'
import { isAccessDenied, stat } from '../../files/index.ts'

// The links along a path below base, in order, up to the first entry that
// Atlas cannot read, and that entry. Windows can report a missing entry
// below a file, so remember when a file occupies a folder's path.
export type Walk = {
  found: string[]
  file?: string
  stop?: { entry: string; denied: boolean; code?: string }
}

export function links(base: string, path: string): Walk {
  const found: string[] = []
  let current = base
  let file: string | undefined

  for (const part of relative(base, path).split(sep)) {
    current = join(current, part)

    try {
      const entry = stat(current)

      if (entry?.isSymbolicLink()) found.push(current)
      else if (entry && !entry.isDirectory()) file = current
    } catch (error) {
      return {
        found,
        file,
        stop: {
          entry: current,
          denied: isAccessDenied(error),
          code: (error as NodeJS.ErrnoException).code,
        },
      }
    }
  }

  return { found, file }
}

// Whether a walk along the host's spelling may name its last link. When the
// walk stopped at an entry that Atlas may not read, that entry may be the
// cause, and the link may be unchanged. An entry that Atlas cannot read for
// another reason, right inside the link, comes from a link to a file or to
// itself. Below a plain folder under the link it comes from that folder. A
// host skill folder link to a folder that Atlas may not search stops the
// walk at the copy's path, the last entry. linkLead then shows whether that
// link leads elsewhere, and the message names no link.
export function blamed(walk: Walk, link: string, folder: string): boolean {
  const { stop } = walk

  if (stop === undefined) return true
  if (dirname(stop.entry) !== link) return false

  return !stop.denied || link === folder
}
