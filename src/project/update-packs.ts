import { mark, toned } from '../output/index.ts'
import {
  selectPack,
  type Manifest,
  type Selection,
  type Pin,
} from '../manifest/index.ts'
import { type Lockfile } from '../lock/index.ts'
import { type ProjectContext } from './context.ts'
import {
  withUpgradeLock,
  validateState,
  hasDirectory,
  missingAtlasError,
} from './write-lock.ts'
import { manifestLocation, manifestForWrite } from './manifest-file.ts'
import { readLock } from './lockfile.ts'
import { sourceRoot } from './sources.ts'
import { lockedPackNames, resolveSelections } from './selection.ts'
import { writePlan } from './write-plan.ts'
import { type ProjectReport } from './report.ts'
import { type PackUpdate, packUpdateLines } from './pack-update-lines.ts'
import { updateTargets, type UpdateTarget } from './update-targets.ts'
import { validateProjectScope } from './scopes/index.ts'

type UpdateOptions = { names?: readonly string[]; folder?: string | undefined }

export async function previewPackUpdates(
  context: ProjectContext,
  { names = [], folder }: UpdateOptions = {},
): Promise<PackUpdate[]> {
  if (folder !== undefined) validateProjectScope(context, folder)

  validateState(context)

  if (!hasDirectory(context)) throw missingAtlasError(context)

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

async function prepareUpdate(
  context: ProjectContext,
  { names, folder }: { names: readonly string[]; folder: string | undefined },
): Promise<{
  updates: PackUpdate[]
  changed: number
  plan: ReturnType<typeof writePlan>
}> {
  const location = manifestLocation(context)
  const manifest = manifestForWrite(context, location)
  const lock = readLock(context)

  const targets = updateTargets(context, manifest, {
    names,
    folder,
    label: location.label,
    lock,
  })

  const resolved = await resolveSelections(context, manifest, lock)

  const planned = await planUpdates(
    context,
    manifest,
    lock,
    targets,
    ({ name, folder }) =>
      folder === undefined
        ? resolved.packs[name]!
        : resolved.scopes![folder]!.packs[name]!,
  )

  const updates = planned.map(({ row }) => row)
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

  return { updates, changed, plan }
}

async function planUpdates(
  context: ProjectContext,
  manifest: Manifest,
  lock: Lockfile | undefined,
  targets: readonly UpdateTarget[],
  current: (target: UpdateTarget) => Selection | Promise<Selection>,
): Promise<{ row: PackUpdate; next: Selection }[]> {
  const knownPacks = lockedPackNames(lock)
  const planned = []

  for (const target of targets) {
    const { name, folder } = target
    const selected = await current(target)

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
      },
      next,
    })
  }

  return planned
}

function packPins(packs: Record<string, Selection>): Record<string, Pin> {
  return Object.fromEntries(
    Object.entries(packs).map(([name, { pin }]) => [name, pin]),
  )
}
