import { AtlasError, suggest } from '../../errors/index.ts'
import { quoteHeading } from '../../guidance/index.ts'
import { type DisabledSections, type Manifest } from '../../manifest/index.ts'
import { type OutputLine } from '../../output/index.ts'
import { type ProjectContext } from '../context.ts'
import { describeRules, type GuidanceBudget } from '../guidance-rules.ts'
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

  return withUpgradeLock(context, async () => {
    const location = manifestLocation(context)
    const manifest = manifestForWrite(context, location)
    const folders = Object.keys(manifest.scopes ?? {})
    const scope = folder === undefined ? undefined : manifest.scopes?.[folder]

    if (folder !== undefined) {
      validateScopeSpelling(folder, folders)

      if (!Object.hasOwn(manifest.scopes ?? {}, folder))
        throw unknownScopeError(folder, folders)
    }

    const scoped =
      folder === undefined ? undefined : scopeTarget(context, folder, undefined)

    const pins = (scope ?? manifest).packs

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

    const lock = readLock(context)
    let checked: Promise<void> | undefined

    const beforeRemote = () =>
      (checked ??= checkGuidanceEdits(context, manifest, {
        lock,
        folder,
        changesPins: true,
      }))

    const options = { lock, folder, beforeRemote }
    const selected = await selectPinnedPack(context, manifest, pack, options)
    const disabled = (scope ?? manifest).disabled
    const current = disabled?.[pack] ?? []
    const { entries, section } = editDisabled(request, selected.pack, current)
    const changed = entries !== current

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

    const overrides = new Map([[pack, selected]])

    const resolved = changed
      ? await resolveSelections(context, next, lock, { ...options, overrides })
      : undefined

    const packs = resolved
      ? folder === undefined
        ? resolved.packs
        : resolved.scopes![folder]!.packs
      : await resolvePacks(context, next, { ...options, overrides })

    const plan =
      resolved &&
      writePlan(context, location, next, resolved, {
        writeManifest: true,
      })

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

    plan?.apply(context.beforeGuidanceRename)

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
      warnings:
        plan?.messages.filter(
          (line) =>
            typeof line !== 'string' &&
            'tone' in line &&
            line.tone === 'warning',
        ) ?? [],
    }
  })
}

function withDisabled(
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
