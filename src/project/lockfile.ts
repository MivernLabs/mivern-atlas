import { portablePath, readStateText } from '../files/index.ts'
import {
  type LockedPack,
  type Lockfile,
  parseLockfile,
  invalidLockJson,
  planCachedPackRemoval,
} from '../lock/index.ts'
import {
  type ProjectContext,
  destination,
  label,
  scopeFlags,
} from './context.ts'
import { type ManifestLocation } from './manifest-file.ts'

export function readLock(context: ProjectContext): Lockfile | undefined {
  const flags = scopeFlags(context)

  const file = label(context, context.lockfile)

  const raw = readStateText(
    destination(context, context.lockfile),
    (cause) => invalidLockJson(file, flags, cause),
    file,
  )

  return raw === undefined
    ? undefined
    : parseLockfile(raw, { flags, label: file })
}

export function guidanceStatePaths(
  context: ProjectContext,
  location: ManifestLocation,
): { lockPath: string; manifestPath: string } {
  const lockPath = destination(context, context.lockfile)
  const manifestPath = destination(context, location.path)

  if (manifestPath === lockPath)
    throw new Error(
      `The manifest and guidance lock resolve to the same file at ${portablePath(manifestPath)}.`,
    )

  return { lockPath, manifestPath }
}

export function retirePackCache(
  context: ProjectContext,
  retired: LockedPack | undefined,
  lock: Lockfile | undefined,
): (() => void) | undefined {
  if (!retired || retired.source === 'atlas' || !lock) return undefined

  const groups = [lock, ...Object.values(lock.scopes ?? {})]

  const stillPinned = groups.some(({ packs }) =>
    Object.values(packs).some(({ sha256 }) => sha256 === retired.sha256),
  )

  return stillPinned ? undefined : planCachedPackRemoval(context.cache, retired)
}
