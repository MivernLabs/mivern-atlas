import { AtlasError } from '../errors/index.ts'
import { type Lockfile } from '../lock/index.ts'
import {
  selectPack,
  PackVersionMissing,
  type Manifest,
  type PackGroups,
  type Selection,
} from '../manifest/index.ts'
import { type ProjectContext } from './context.ts'
import { type ManifestLocation } from './manifest-file.ts'
import { type PackUpdate } from './pack-update-lines.ts'
import { lockedPackNames, resolveSelections } from './selection.ts'
import { disabledChanges } from './toggles/index.ts'
import { sourceRoot } from './sources.ts'
import { updateTargets } from './update-targets.ts'

export type UpdateChoice = PackUpdate & { source: string }
export type PlannedUpdate = { row: UpdateChoice; next: Selection }
export type UpdateState = {
  location: ManifestLocation
  manifest: Manifest
  lock: Lockfile | undefined
}

export async function revalidateUpdates(
  context: ProjectContext,
  { manifest, lock }: UpdateState,
  selected: readonly PlannedUpdate[],
): Promise<PlannedUpdate[]> {
  const confirmed: PlannedUpdate[] = []
  const root = sourceRoot(context, manifest)
  const knownPacks = lockedPackNames(lock)

  for (const { row, next } of selected) {
    const name = row.after.name

    const changed = new AtlasError(
      'picker-pack-changed',
      `${name} changed while the picker was open. Run atlas update -i again.`,
    )

    let fresh: Selection

    try {
      fresh = await selectPack(root, manifest.sources, name, undefined, {
        knownPacks,
        checking: selected.length,
        onProgress: context.onProgress,
      })
    } catch (cause) {
      const missing =
        cause instanceof PackVersionMissing ||
        (cause instanceof AtlasError &&
          ['unknown-local-pack', 'github-directory-missing'].includes(
            cause.code,
          ))

      if (!missing) throw cause

      changed.cause = cause
      throw changed
    }

    if (
      fresh.pack.version !== next.pack.version ||
      fresh.lock.sha256 !== next.lock.sha256
    )
      throw changed

    confirmed.push({ row, next: fresh })
  }

  return confirmed
}

export async function planUpdates(
  context: ProjectContext,
  { manifest, lock, location }: UpdateState,
  { names, folder }: { names: readonly string[]; folder: string | undefined },
): Promise<{ resolved: PackGroups<Selection>; planned: PlannedUpdate[] }> {
  const targets = updateTargets(context, manifest, {
    names,
    folder,
    label: location.label,
    lock,
  })

  const resolved = await resolveSelections(context, manifest, lock)
  const knownPacks = lockedPackNames(lock)
  const planned: PlannedUpdate[] = []

  for (const { name, folder } of targets) {
    const selected =
      folder === undefined
        ? resolved.packs[name]!
        : resolved.scopes![folder]!.packs[name]!

    const next = await selectPack(
      sourceRoot(context, manifest),
      manifest.sources,
      name,
      undefined,
      { knownPacks, checking: targets.length, onProgress: context.onProgress },
    )

    const same = selected.pack.version === next.pack.version
    const after = same ? selected.pack : next.pack

    const disabled =
      folder === undefined
        ? manifest.disabled
        : manifest.scopes?.[folder]?.disabled

    planned.push({
      row: {
        before: selected.pack,
        after,
        folder,
        disabled: disabledChanges(selected.pack, after, disabled?.[name]),
        source: next.lock.source,
      },
      next,
    })
  }

  return { resolved, planned }
}
