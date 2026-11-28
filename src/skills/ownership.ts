import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import {
  portablePath,
  stat,
  readOptional,
  replaceFile,
} from '../files/index.ts'
import {
  digest,
  collectLocal,
  marker,
  UnsupportedSkillResource,
} from './resources.ts'

export function verifiedUnmarked(
  directory: string,
  sha256: string,
  user: boolean,
): boolean {
  return digest(collectLocal(directory, 'adopt', user)) === sha256
}

// The ownership file Atlas writes in each copy. A copy Atlas adopted rather
// than created says so with adopted: true. The file travels with the copy, so
// a clone knows the folder is the user's. A copy Atlas created has no origin
// field, as in every file Atlas 0.2.0 wrote.
export function markerText({
  source,
  revision,
  sha256,
  adopted,
}: {
  source: string
  revision?: string
  sha256: string
  adopted?: boolean
}): string {
  return (
    JSON.stringify({
      source,
      revision,
      sha256,
      ...(adopted ? { adopted: true } : {}),
    }) + '\n'
  )
}

export function ownershipAt(target: string, user: boolean) {
  const path = join(target, marker)
  const info = stat(target)?.isDirectory() ? stat(path) : undefined

  if (!info || !info.isFile() || (user && info.nlink > 1)) return undefined

  return JSON.parse(readFileSync(path, 'utf8')) as {
    source?: string
    revision?: string
    sha256?: string
    adopted?: unknown
  } | null
}

// Whether the ownership file at target says Atlas adopted the copy. An
// unreadable file says nothing.
export function markedAdopted(target: string, user: boolean): boolean {
  try {
    return ownershipAt(target, user)?.adopted === true
  } catch (error) {
    if (error instanceof SyntaxError) return false

    throw error
  }
}

// Whether target holds an ownership file in the form Atlas writes, whatever
// pin it names.
export function atlasMarker(target: string, user: boolean): boolean {
  try {
    const installed = ownershipAt(target, user)

    return (
      typeof installed?.source === 'string' &&
      typeof installed.sha256 === 'string' &&
      readOptional(join(target, marker)) ===
        markerText({
          source: installed.source,
          revision: installed.revision,
          sha256: installed.sha256,
          adopted: installed.adopted === true,
        })
    )
  } catch (error) {
    if (error instanceof SyntaxError) return false

    throw error
  }
}

// Adds the origin field to an ownership file that Atlas 0.2.0 wrote for a
// copy it adopted, so the file carries the fact when a record no longer does.
export function markAdopted(target: string, user: boolean): void {
  const installed = ownershipAt(target, user)

  if (!atlasMarker(target, user) || !installed?.source || !installed.sha256)
    throw new Error(
      `Skill ownership file at ${portablePath(target)} changed. Rerun the command.`,
    )

  replaceFile(
    join(target, marker),
    markerText({
      source: installed.source,
      revision: installed.revision,
      sha256: installed.sha256,
      adopted: true,
    }),
  )
}

export function verifiedCopy(
  target: string,
  sha256: string | undefined,
  user: boolean,
): boolean {
  if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256)) return false

  try {
    return digest(collectLocal(target, 'installed', user)) === sha256
  } catch (error) {
    if (error instanceof UnsupportedSkillResource) return false

    throw error
  }
}

// Sync, doctor and skill removal refuse an edited copy with the same advice.
export function localEditsMessage(
  target: string,
  action = 'reinstalling',
): string {
  return `"${portablePath(target)}" has local edits. Back it up before ${action}.`
}

// Whether an Atlas-managed copy differs from the checksum in its ownership file.
export function hasLocalEdits(target: string, user: boolean): boolean {
  const installed = ownershipAt(target, user)

  return (
    installed?.sha256 !== undefined &&
    installed.sha256 !== digest(collectLocal(target, 'installed', user))
  )
}
