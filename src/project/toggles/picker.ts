import { AtlasError } from '../../errors/index.ts'
import { packToggles, sectionKey } from '../../guidance/index.ts'
import { guidanceLimits } from '../../hosts/index.ts'
import { type DisabledSection, type Selection } from '../../manifest/index.ts'
import { renderLine, type OutputLine } from '../../output/index.ts'
import { type ProjectContext } from '../context.ts'
import { describeRules, resolveRulePacks } from '../guidance-rules.ts'
import { manifestLocation, snapshotPickerManifest } from '../manifest-file.ts'
import { validateProjectScope } from '../scopes/index.ts'
import { requireAtlasState, withUpgradeLock } from '../write-lock.ts'
import {
  planRuleToggle,
  ruleResolution,
  ruleToggleState,
  withDisabled,
} from './command.ts'
import { disabledEntry } from './edit.ts'
import { toggleWarnings } from './fix.ts'
import { type ToggleGroup } from './groups.ts'
import { staleSections } from './stale.ts'

export type RuleChoice = {
  readonly heading: string
  readonly occurrence: number | undefined
  readonly checked: boolean
  readonly locked: boolean
}

export type RuleChoiceGroup = {
  readonly pack: string
  readonly version: string
  readonly sections: readonly RuleChoice[]
}

type InteractiveRules = {
  readonly groups: readonly RuleChoiceGroup[]
  readonly warnings: readonly OutputLine[]
  measure: (checked: ReadonlySet<RuleChoice>) => {
    bytes: number
    limit: number
    label: string
  }
  apply: (checked: ReadonlySet<RuleChoice>) => Promise<{
    changed: number
    warnings: OutputLine[]
  }>
}

export async function prepareInteractiveRules(
  context: ProjectContext,
  folder: string | undefined,
): Promise<InteractiveRules> {
  if (folder !== undefined) validateProjectScope(context, folder)

  requireAtlasState(context)

  const location = manifestLocation(context)

  const { snapshot, assertManifestUnchanged } = snapshotPickerManifest(
    context,
    location,
    'atlas rules -i',
  )

  const state = ruleToggleState(context, folder, { location, snapshot })
  const { manifest, disabled, scoped } = state

  const packs = await resolveRulePacks(
    context,
    manifest,
    ruleResolution(context, state),
  )

  const toggles = Object.fromEntries(
    Object.entries(packs).map(([name, { pack }]) => [
      name,
      packToggles(pack.markdown, disabled?.[name] ?? []),
    ]),
  )

  assertManifestUnchanged()

  const group = { folder, packs, toggles }
  const warnings = toggleWarnings(context, [], staleSections(group))
  const announced = new Set(warnings.map((line) => renderLine(line)))
  const groups = ruleChoices(group)

  function selection(checked: ReadonlySet<RuleChoice>) {
    let changed = 0

    const updated = Object.fromEntries(
      groups.flatMap(({ pack, sections }) => {
        const existing = disabled?.[pack] ?? []
        const { positions, sections: headings } = toggles[pack]!

        const entries: DisabledSection[] = existing.filter((_, index) => {
          const position = positions[index]

          return position === undefined || !checked.has(sections[position]!)
        })

        for (const [index, choice] of sections.entries()) {
          const enabled = checked.has(choice)

          if (choice.checked === enabled || choice.locked) continue

          changed += 1

          if (!enabled) entries.push(disabledEntry(headings[index]!, existing))
        }

        return entries.length ? [[pack, entries]] : []
      }),
    )

    return {
      changed,
      next: changed
        ? withDisabled(manifest, { folder, disabled: updated })
        : manifest,
    }
  }

  return {
    groups,
    warnings,
    measure(checked) {
      const { file, budgets } = describeRules(
        context,
        selection(checked).next,
        packs,
        scoped,
      )

      const budget = budgets[0]

      if (budget?.host === 'antigravity')
        return {
          bytes: budget.bytes,
          limit: budget.limit,
          label: 'Antigravity',
        }

      return {
        bytes: budget?.bytes ?? file.bytes,
        limit: budget?.limit ?? guidanceLimits.codex,
        label:
          budget && budget.files.length > 1
            ? 'Codex chain, default'
            : 'Codex default',
      }
    },
    async apply(checked) {
      const { changed, next } = selection(checked)

      if (changed === 0) return { changed, warnings: [] }

      return withUpgradeLock(
        context,
        async () => {
          const write = await planRuleToggle(context, state, next, {
            options: ruleResolution(context, state),
            verify(current) {
              assertManifestUnchanged()
              assertPacksUnchanged(packs, current)
            },
          })

          const warnings = write
            .apply()
            .filter((line) => !announced.has(renderLine(line)))

          return { changed, warnings }
        },
        assertManifestUnchanged,
      )
    },
  }
}

function ruleChoices({ packs, toggles }: ToggleGroup): RuleChoiceGroup[] {
  return Object.entries(packs).map(
    ([
      pack,
      {
        pack: { version },
      },
    ]) => {
      const { sections, disabled, unresolved } = toggles[pack]!

      // The manifest cannot store both a plain heading and numbered entries for it.
      const ambiguous = new Set(
        unresolved.flatMap(({ reason, entry }) =>
          reason === 'ambiguous' && typeof entry === 'string'
            ? [sectionKey(entry)]
            : [],
        ),
      )

      return {
        pack,
        version,
        sections: sections.map(({ heading, occurrence }, index) => ({
          heading,
          occurrence,
          checked: !disabled.has(index),
          locked: ambiguous.has(sectionKey(heading)),
        })),
      }
    },
  )
}

function assertPacksUnchanged(
  previous: Record<string, Selection>,
  current: Record<string, Selection>,
): void {
  for (const [name, { lock }] of Object.entries(previous)) {
    const selected = current[name]?.lock

    if (selected?.sha256 !== lock.sha256 || selected.commit !== lock.commit)
      throw new AtlasError(
        'picker-pack-changed',
        `${name} changed while the picker was open. Run atlas rules -i again.`,
      )
  }
}
