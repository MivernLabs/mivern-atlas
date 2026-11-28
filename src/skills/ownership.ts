import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { portablePath, stat } from '../files/index.ts'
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

export function markerText({
  source,
  revision,
  sha256,
}: {
  source: string
  revision?: string
  sha256: string
}): string {
  return JSON.stringify({ source, revision, sha256 }) + '\n'
}

export function ownershipAt(target: string, user: boolean) {
  const path = join(target, marker)
  const info = stat(target)?.isDirectory() ? stat(path) : undefined

  if (!info || !info.isFile() || (user && info.nlink > 1)) return undefined

  return JSON.parse(readFileSync(path, 'utf8')) as {
    source?: string
    revision?: string
    sha256?: string
  } | null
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
