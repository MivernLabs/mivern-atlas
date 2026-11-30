import { mark, toned, type OnProgress } from '../output/index.ts'
import { type Selection, type Pin, type PackGroups } from '../manifest/index.ts'
import {
  type ProtectedSkillPaths,
  type ReadSkillPaths,
} from '../skills/index.ts'
import { type ProjectContext } from './context.ts'
import {
  withUpgradeLock,
  requireAtlasState,
  previewSkillPaths,
} from './write-lock.ts'
import {
  manifestLocation,
  snapshotPickerManifest,
  manifestForWrite,
} from './manifest-file.ts'
import { readLock } from './lockfile.ts'
import { resolveSelections } from './selection.ts'
import { writePlan } from './write-plan.ts'
import { type ProjectReport } from './report.ts'
import { type PackUpdate, packUpdateLines } from './pack-update-lines.ts'
import {
  planUpdates,
  revalidateUpdates,
  type UpdateChoice,
  type PlannedUpdate,
  type UpdateState,
} from './update-candidates.ts'
import { shiftedWarnings } from './toggles/index.ts'
import { validateProjectScope } from './scopes/index.ts'

type UpdateOptions = { names?: readonly string[]; folder?: string | undefined }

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

  const { updates } = await prepareUpdate(context, {
    names,
    folder,
    skillPaths: () => previewSkillPaths(context),
  })

  return updates
}

export function updatePacks(
  context: ProjectContext,
  { names = [], folder }: UpdateOptions = {},
): Promise<ProjectReport> {
  if (folder !== undefined) validateProjectScope(context, folder)

  return withUpgradeLock(context, async (skillPaths) => {
    const { updates, changed, plan } = await prepareUpdate(context, {
      names,
      folder,
      skillPaths,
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

    return {
      counts,
      lines: [
        status,
        ...rows,
        ...messages,
        ...updates.flatMap(({ after, folder, disabled }) =>
          shiftedWarnings(context, after, folder, disabled),
        ),
      ],
    }
  })
}

export async function prepareInteractiveUpdate(
  context: ProjectContext,
  { names = [], folder }: UpdateOptions,
): Promise<InteractiveUpdate> {
  validateUpdatePreview(context, folder)

  const location = manifestLocation(context)

  const { snapshot, assertManifestUnchanged } = snapshotPickerManifest(
    context,
    location,
    'atlas update -i',
  )

  const state = readUpdateState(context, location, snapshot)
  const { planned } = await planUpdates(context, state, { names, folder })

  const available = planned.filter(
    ({ row }) => Bun.semver.order(row.after.version, row.before.version) > 0,
  )

  return {
    updates: available.map(({ row }) => row),
    apply(chosen, onProgress) {
      const selected = available.filter(({ row }) => chosen.has(row))

      return withUpgradeLock(
        context,
        async (skillPaths) => {
          if (selected.length === 0) return undefined

          const currentContext = { ...context, onProgress }
          const currentState = readUpdateState(currentContext, location)

          // Resolve current pins and selected targets under the write lock.
          const pins = await resolveSelections(
            currentContext,
            currentState.manifest,
            currentState.lock,
          )

          const confirmed = await revalidateUpdates(
            currentContext,
            currentState,
            selected,
          )

          assertManifestUnchanged()

          const { plan } = planUpdateWrites(currentContext, currentState, {
            resolved: pins,
            planned: confirmed,
            skillPaths: skillPaths(),
          })

          plan.apply(context.beforeGuidanceRename)

          return {
            counts: plan.counts,
            lines: [
              ...plan.messages,
              ...confirmed.flatMap(({ row: { after, folder, disabled } }) =>
                shiftedWarnings(context, after, folder, disabled),
              ),
            ],
          }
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

  requireAtlasState(context)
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
  options: {
    names: readonly string[]
    folder: string | undefined
    skillPaths: ReadSkillPaths
  },
): Promise<{
  updates: PackUpdate[]
  changed: number
  plan: ReturnType<typeof writePlan>
}> {
  const { skillPaths, ...filter } = options
  const state = readUpdateState(context)
  const { resolved, planned } = await planUpdates(context, state, filter)

  const updates = planned.map(
    ({ row: { before, after, folder, disabled } }) => ({
      before,
      after,
      folder,
      disabled,
    }),
  )

  const { changed, plan } = planUpdateWrites(context, state, {
    resolved,
    planned,
    skillPaths: skillPaths(),
  })

  return { updates, changed, plan }
}

function planUpdateWrites(
  context: ProjectContext,
  { manifest, location }: UpdateState,
  options: {
    resolved: PackGroups<Selection>
    planned: readonly PlannedUpdate[]
    skillPaths: ProtectedSkillPaths
  },
): { changed: number; plan: ReturnType<typeof writePlan> } {
  const { resolved, planned, skillPaths } = options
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
              { ...manifest.scopes?.[folder], packs: packPins(packs) },
            ]),
          ),
        }),
  }

  const plan = writePlan(context, location, next, resolved, {
    writeManifest: changed > 0,
    skillPaths,
  })

  return { changed, plan }
}

function packPins(packs: Record<string, Selection>): Record<string, Pin> {
  return Object.fromEntries(
    Object.entries(packs).map(([name, { pin }]) => [name, pin]),
  )
}
