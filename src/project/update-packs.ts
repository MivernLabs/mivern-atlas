import { join } from 'node:path'
import { AtlasError } from '../errors/index.ts'
import { readBytes, stat } from '../files/index.ts'
import { mark, toned, type OnProgress } from '../output/index.ts'
import {
  selectPack,
  type Manifest,
  type Selection,
  type Pin,
  type PackGroups,
} from '../manifest/index.ts'
import { type Lockfile } from '../lock/index.ts'
import { destination, type ProjectContext } from './context.ts'
import {
  withUpgradeLock,
  validateState,
  hasDirectory,
  missingAtlasError,
} from './write-lock.ts'
import {
  manifestLocation,
  manifestForWrite,
  type ManifestLocation,
} from './manifest-file.ts'
import { readLock } from './lockfile.ts'
import { sourceRoot } from './sources.ts'
import { lockedPackNames, resolveSelections } from './selection.ts'
import { writePlan } from './write-plan.ts'
import { type ProjectReport } from './report.ts'
import { type PackUpdate, packUpdateLines } from './pack-update-lines.ts'
import { updateTargets } from './update-targets.ts'
import { validateProjectScope } from './scopes/index.ts'

type UpdateOptions = { names?: readonly string[]; folder?: string | undefined }

type UpdateChoice = PackUpdate & { source: string }
type PlannedUpdate = { row: UpdateChoice; next: Selection }
type UpdateState = {
  location: ManifestLocation
  manifest: Manifest
  lock: Lockfile | undefined
}
type InteractiveUpdate = {
  updates: readonly UpdateChoice[]
  apply: (
    chosen: ReadonlySet<PackUpdate>,
    onProgress: OnProgress | undefined,
  ) => Promise<ProjectReport | undefined>
}

export async function previewPackUpdates(
  context: ProjectContext,
  { names = [], folder }: UpdateOptions = {},
): Promise<PackUpdate[]> {
  validateUpdatePreview(context, folder)

  const { updates } = await prepareUpdate(context, { names, folder })

  return updates
}

export function updatePacks(
  context: ProjectContext,
  { names = [], folder }: UpdateOptions = {},
): Promise<ProjectReport> {
  if (folder !== undefined) validateProjectScope(context, folder)

  return withUpgradeLock(context, async () => {
    const { updates, changed, plan } = await prepareUpdate(context, {
      names,
      folder,
    })

    plan.apply(context.beforeGuidanceRename)

    const { messages, counts } = plan
    const filtered = names.length > 0 || folder !== undefined

    const status =
      changed > 0
        ? toned('success', [
            mark('verb', 'Updated'),
            ` ${changed} pack ${changed === 1 ? 'pin' : 'pins'} and synced guidance.`,
          ])
        : toned(
            'info',
            filtered
              ? 'Checked pack pins are current in the configured sources.'
              : 'Selected packs are current in the configured sources.',
          )

    const rows = changed > 0 || filtered ? packUpdateLines(updates) : []

    return { counts, lines: [status, ...rows, ...messages] }
  })
}

export async function prepareInteractiveUpdate(
  context: ProjectContext,
  { names = [], folder }: UpdateOptions,
): Promise<InteractiveUpdate> {
  validateUpdatePreview(context, folder)

  const location = manifestLocation(context)
  const path = destination(context, location.path)
  const initial = readBytes(path)

  const alternate =
    context.scope === 'project'
      ? location.path === context.manifest
        ? join(context.directory, 'atlas.json')
        : context.manifest
      : undefined

  const state = readUpdateState(context, location, initial?.toString('utf8'))
  const { planned } = await planUpdates(context, state, { names, folder })

  const available = planned.filter(
    ({ row }) => Bun.semver.order(row.after.version, row.before.version) > 0,
  )

  function assertManifestUnchanged(): void {
    const current = readBytes(destination(context, location.path))

    if (
      current === undefined ||
      initial?.equals(current) !== true ||
      (alternate !== undefined && stat(alternate) !== undefined)
    ) {
      throw new AtlasError(
        'picker-manifest-changed',
        'atlas.json changed while the picker was open. Run atlas update -i again.',
      )
    }
  }

  return {
    updates: available.map(({ row }) => row),
    apply(chosen, onProgress) {
      const selected = available.filter(({ row }) => chosen.has(row))

      return withUpgradeLock(
        context,
        async () => {
          if (selected.length === 0) return undefined

          const currentContext = { ...context, onProgress }
          const currentState = readUpdateState(currentContext, location)

          // Read current pins and the lock under the write lock, then apply the
          // exact versions the picker displayed.
          const pins = await resolveSelections(
            currentContext,
            currentState.manifest,
            currentState.lock,
          )

          assertManifestUnchanged()

          const { plan } = planUpdateWrites(
            currentContext,
            currentState,
            pins,
            selected,
          )

          plan.apply(context.beforeGuidanceRename)

          return { counts: plan.counts, lines: plan.messages }
        },
        assertManifestUnchanged,
      )
    },
  }
}

function validateUpdatePreview(
  context: ProjectContext,
  folder: string | undefined,
): void {
  if (folder !== undefined) validateProjectScope(context, folder)

  validateState(context)

  if (!hasDirectory(context)) throw missingAtlasError(context)
}

function readUpdateState(
  context: ProjectContext,
  location = manifestLocation(context),
  snapshot?: string,
): UpdateState {
  const manifest = manifestForWrite(context, location, snapshot)
  const lock = readLock(context)

  return { location, manifest, lock }
}

async function prepareUpdate(
  context: ProjectContext,
  options: { names: readonly string[]; folder: string | undefined },
): Promise<{
  updates: PackUpdate[]
  changed: number
  plan: ReturnType<typeof writePlan>
}> {
  const state = readUpdateState(context)
  const { resolved, planned } = await planUpdates(context, state, options)

  const updates = planned.map(({ row: { before, after, folder } }) => ({
    before,
    after,
    folder,
  }))

  const { changed, plan } = planUpdateWrites(context, state, resolved, planned)

  return { updates, changed, plan }
}

function planUpdateWrites(
  context: ProjectContext,
  { manifest, location }: UpdateState,
  resolved: PackGroups<Selection>,
  planned: readonly PlannedUpdate[],
): { changed: number; plan: ReturnType<typeof writePlan> } {
  let changed = 0

  for (const { row, next } of planned) {
    if (row.before.version === row.after.version) continue

    const packs =
      row.folder === undefined
        ? resolved.packs
        : resolved.scopes![row.folder]!.packs

    packs[row.before.name] = next
    changed += 1
  }

  const next = {
    ...manifest,
    packs: packPins(resolved.packs),
    ...(manifest.scopes === undefined
      ? {}
      : {
          scopes: Object.fromEntries(
            Object.entries(resolved.scopes ?? {}).map(([folder, { packs }]) => [
              folder,
              { packs: packPins(packs) },
            ]),
          ),
        }),
  }

  const plan = writePlan(context, location, next, resolved, {
    writeManifest: changed > 0,
  })

  return { changed, plan }
}

async function planUpdates(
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

    planned.push({
      row: {
        before: selected.pack,
        after: same ? selected.pack : next.pack,
        folder,
        source: next.lock.source,
      },
      next,
    })
  }

  return { resolved, planned }
}

function packPins(packs: Record<string, Selection>): Record<string, Pin> {
  return Object.fromEntries(
    Object.entries(packs).map(([name, { pin }]) => [name, pin]),
  )
}
