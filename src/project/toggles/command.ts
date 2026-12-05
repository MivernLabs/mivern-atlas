import { AtlasError, suggest } from '../../errors/index.ts'
import { quoteHeading } from '../../guidance/index.ts'
import {
  type DisabledSections,
  type Manifest,
  type Selection,
} from '../../manifest/index.ts'
import { type OutputLine } from '../../output/index.ts'
import { type ProjectContext } from '../context.ts'
import { describeRules } from '../guidance-rules.ts'
import { type GuidanceBudget } from '../guidance-budgets.ts'
import { readLock } from '../lockfile.ts'
import { manifestForWrite, manifestLocation } from '../manifest-file.ts'
import { checkGuidanceEdits } from '../plan-guidance-writes.ts'
import {
  scopeTarget,
  unknownScopeError,
  validateProjectScope,
  validateScopeSpelling,
} from '../scopes/index.ts'
import {
  resolvePacks,
  resolveSelections,
  selectPinnedPack,
} from '../selection.ts'
import { type ProtectedSkillPaths } from '../../skills/index.ts'
import { withUpgradeLock } from '../write-lock.ts'
import { writePlan } from '../write-plan.ts'
import { editDisabled, type ToggleRequest } from './edit.ts'

type ToggleResult = {
  pack: string
  version: string
  heading: string
  occurrence: number | null
  enabled: boolean
  changed: boolean
  bytes: number
  file: { path: string | null; bytes: number }
}

export function toggleRule(
  context: ProjectContext,
  request: ToggleRequest,
): Promise<{
  result: ToggleResult
  budgets: GuidanceBudget[]
  warnings: OutputLine[]
}> {
  const { folder, pack, enabled } = request

  if (folder !== undefined) validateProjectScope(context, folder)

  return withUpgradeLock(context, async (skillPaths) => {
    const state = ruleToggleState(context, folder)
    const { manifest, pins, disabled, scoped } = state

    if (!Object.hasOwn(pins, pack)) {
      const target =
        folder !== undefined
          ? `Scope ${quoteHeading(folder)}`
          : context.scope === 'user'
            ? 'This profile'
            : 'This project'

      throw new AtlasError(
        'unselected-rule-pack',
        `${target} does not select ${quoteHeading(pack)}.`,
        { suggestions: suggest(pack, Object.keys(pins)).map(quoteHeading) },
      )
    }

    const options = ruleResolution(context, state)
    const selected = await selectPinnedPack(context, manifest, pack, options)
    const current = disabled?.[pack] ?? []

    const { entries, section } = editDisabled(
      context,
      request,
      selected.pack,
      current,
    )

    const changed = entries !== current

    const overrides = new Map([[pack, selected]])

    const next = changed
      ? withDisabled(manifest, {
          folder,
          disabled: Object.fromEntries(
            Object.keys(pins).flatMap((name) => {
              const sections = name === pack ? entries : disabled?.[name]

              return sections?.length ? [[name, [...sections]]] : []
            }),
          ),
        })
      : manifest

    const write = changed
      ? await planRuleToggle(context, state, next, {
          options,
          overrides,
          skillPaths: skillPaths(),
        })
      : undefined

    const packs =
      write?.packs ??
      (await resolvePacks(context, next, { ...options, overrides }))

    const { file, budgets, items } = describeRules(context, next, packs, scoped)

    const item = items.find(
      (item) => item.kind === 'pack' && item.name === pack,
    )

    const rendered =
      item?.kind === 'pack' && section
        ? item.sections.find(
            ({ heading, occurrence }) =>
              heading === section.heading && occurrence === section.occurrence,
          )
        : undefined

    const warnings = write?.apply() ?? []

    return {
      result: {
        pack,
        version: selected.pack.version,
        heading: section?.heading ?? request.heading,
        occurrence:
          (section === undefined ? request.occurrence : section.occurrence) ??
          null,
        enabled,
        changed,
        bytes: rendered?.bytes ?? 0,
        file: { path: file.path, bytes: file.bytes },
      },
      budgets,
      warnings,
    }
  })
}

export function ruleToggleState(
  context: ProjectContext,
  folder: string | undefined,
  {
    location = manifestLocation(context),
    snapshot,
  }: {
    location?: ReturnType<typeof manifestLocation>
    snapshot?: string | undefined
  } = {},
) {
  const manifest = manifestForWrite(context, location, snapshot)
  const folders = Object.keys(manifest.scopes ?? {})

  if (folder !== undefined) {
    validateScopeSpelling(folder, folders)

    if (!Object.hasOwn(manifest.scopes ?? {}, folder)) {
      throw unknownScopeError(folder, folders)
    }
  }

  const group = folder === undefined ? manifest : manifest.scopes![folder]!

  const scoped =
    folder === undefined ? undefined : scopeTarget(context, folder, undefined)

  return {
    location,
    manifest,
    pins: group.packs,
    disabled: group.disabled,
    scoped,
    folder,
  }
}

export function ruleResolution(
  context: ProjectContext,
  { manifest, folder }: ReturnType<typeof ruleToggleState>,
) {
  const lock = readLock(context)
  let checked: Promise<void> | undefined

  const beforeRemote = () =>
    (checked ??= checkGuidanceEdits(context, manifest, {
      lock,
      folder,
      changesPins: true,
    }))

  return { lock, folder, beforeRemote }
}

export async function planRuleToggle(
  context: ProjectContext,
  { location }: ReturnType<typeof ruleToggleState>,
  next: Manifest,
  {
    options,
    overrides,
    verify,
    skillPaths,
  }: {
    options: ReturnType<typeof ruleResolution>
    overrides?: ReadonlyMap<string, Selection>
    verify?: (packs: Record<string, Selection>) => void
    // Read under the skill lock that the caller holds.
    skillPaths: ProtectedSkillPaths
  },
) {
  const { folder, lock } = options

  const resolved = await resolveSelections(context, next, lock, {
    ...options,
    overrides: overrides && new Map([[folder, overrides]]),
  })

  const packs =
    folder === undefined ? resolved.packs : resolved.scopes![folder]!.packs

  verify?.(packs)

  const plan = writePlan(context, location, next, resolved, {
    writeManifest: true,
    skillPaths,
  })

  return {
    packs,
    apply(): OutputLine[] {
      plan.apply(context.beforeGuidanceRename)

      return plan.messages.filter(
        (line) =>
          typeof line !== 'string' && 'tone' in line && line.tone === 'warning',
      )
    },
  }
}

export function withDisabled(
  manifest: Manifest,
  {
    folder,
    disabled,
  }: { folder: string | undefined; disabled: DisabledSections },
): Manifest {
  if (folder === undefined) return replaceDisabled(manifest, disabled)

  const scope = replaceDisabled(manifest.scopes![folder]!, disabled)

  return { ...manifest, scopes: { ...manifest.scopes, [folder]: scope } }
}

function replaceDisabled<T extends { disabled?: DisabledSections | undefined }>(
  group: T,
  disabled: DisabledSections,
): T {
  const next = { ...group }

  if (Object.keys(disabled).length === 0) delete next.disabled
  else next.disabled = disabled

  return next
}
