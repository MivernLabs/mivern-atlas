import { lstatSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isAccessDenied, physicalPath, portablePath } from './paths.ts'
import { UnsafeDestination } from './writes.ts'

// Finds the skill copy that a write would land in, by the ownership file
// that Atlas puts in every copy. It reads no skill records, so it also finds
// a copy that another project or scope installed. Each search checks the
// resolved path, where the write lands, and every folder above it. It stops
// below the home, or at the filesystem root for a path outside the home. It
// remembers the folders it found clean, so paths that share folders check
// each one once.
export class SkillMarkerSearch {
  readonly #clean = new Set<string>()

  constructor(
    readonly marker: string,
    // Folders where the search stops without checking them, such as the
    // home.
    readonly stops: readonly string[],
  ) {}

  // The folder at or above path that holds the ownership file, or undefined.
  copyAt(path: string): string | undefined {
    const visited: string[] = []

    for (let folder = resolved(path); ; folder = dirname(folder)) {
      if (this.#clean.has(folder) || this.stops.includes(folder)) break
      if (this.#holdsMarker(folder)) return folder

      visited.push(folder)

      if (dirname(folder) === folder) break
    }

    // Every folder above a clean one is clean too, so only a search that
    // reached the root or a clean folder records what it visited.
    for (const folder of visited) this.#clean.add(folder)

    return undefined
  }

  #holdsMarker(folder: string): boolean {
    try {
      return (
        lstatSync(join(folder, this.marker), { throwIfNoEntry: false }) !==
        undefined
      )
    } catch (error) {
      // A file holds no entries, so the planned file itself holds no marker.
      if ((error as NodeJS.ErrnoException).code === 'ENOTDIR') return false

      throw uncheckedFolder(folder, error)
    }
  }
}

// Any path that Atlas cannot resolve stops the search, because the folders
// above its written spelling are not the ones the write would land in.
function resolved(path: string): string {
  try {
    return physicalPath(path)
  } catch (error) {
    throw uncheckedFolder(path, error)
  }
}

// A path that Atlas cannot check may lead into a copy, so the write stops.
function uncheckedFolder(path: string, error: unknown) {
  const code = (error as NodeJS.ErrnoException).code ?? 'unknown error'

  const step = isAccessDenied(error)
    ? 'Give Atlas access to every folder along that path'
    : 'Check each link and folder along that path'

  return new UnsafeDestination(
    `Atlas cannot check ${portablePath(path)} for a skill copy (${code}). ${step}, then rerun.`,
    { cause: error },
  )
}
