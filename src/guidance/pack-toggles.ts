import { type DisabledSection, type Selection } from '../manifest/index.ts'
import {
  type PackSection,
  packSections,
  sectionKey,
} from './pack-sections/index.ts'
import { normalize } from './sections.ts'
import { type PackRemoval, removeSections } from './filtered-pack.ts'

// A titled pack section with its place among sections of the same heading.
// The occurrence is set only for a heading that the pack repeats.
export type KeyedSection = {
  readonly heading: string
  readonly occurrence: number | undefined
  readonly text: string
}

// An entry that turns off no section. Atlas renders every section it names.
export type UnresolvedSection = {
  readonly entry: DisabledSection
} & (
  | { readonly reason: 'missing' }
  | { readonly reason: 'out-of-range' | 'ambiguous'; readonly count: number }
)

export type PackToggles = {
  readonly text: string
  readonly intro: string
  readonly sections: readonly KeyedSection[]
  readonly disabled: ReadonlySet<number>
  // The section each entry turns off, by index, in entry order.
  readonly positions: readonly (number | undefined)[]
  readonly unresolved: readonly UnresolvedSection[]
  // How Atlas removes the disabled sections, when an entry resolves.
  readonly removal: PackRemoval | undefined
}

// A pack's sections as Atlas renders them, with the ones that entries turn
// off. Atlas parses a pack only when it has entries or the rules view asks.
export function packToggles(
  markdown: string,
  entries: readonly DisabledSection[],
): PackToggles {
  const text = normalize(markdown).trim()
  const parsed = packSections(text)
  const intro = parsed[0]?.heading === undefined ? parsed[0]!.text : ''
  const sections = keyedSections(parsed)

  const resolved = resolveEntries(sections, entries)

  const removal =
    resolved.disabled.size === 0
      ? undefined
      : removeSections({ text, intro, sections, disabled: resolved.disabled })

  return { text, intro, sections, ...resolved, removal }
}

// Toggles for the packs that a root, scope or profile disables sections of.
export function selectionToggles(
  packs: Record<string, Selection>,
  disabled: Record<string, readonly DisabledSection[]> | undefined,
): Record<string, PackToggles> {
  return Object.fromEntries(
    Object.entries(disabled ?? {}).flatMap(([name, entries]) => {
      const selection = packs[name]

      return selection === undefined
        ? []
        : [[name, packToggles(selection.pack.markdown, entries)]]
    }),
  )
}

function keyedSections(sections: readonly PackSection[]): KeyedSection[] {
  const titled = sections.flatMap(({ heading, text }) =>
    heading === undefined ? [] : [{ heading, key: sectionKey(heading), text }],
  )

  const totals = new Map<string, number>()

  for (const { key } of titled) totals.set(key, (totals.get(key) ?? 0) + 1)

  const seen = new Map<string, number>()

  return titled.map(({ heading, key, text }) => {
    const occurrence = (seen.get(key) ?? 0) + 1

    seen.set(key, occurrence)

    return {
      heading,
      occurrence: totals.get(key)! > 1 ? occurrence : undefined,
      text,
    }
  })
}

function resolveEntries(
  sections: readonly KeyedSection[],
  entries: readonly DisabledSection[],
) {
  const byKey = new Map<string, number[]>()

  for (const [index, { heading }] of sections.entries()) {
    const key = sectionKey(heading)
    const matches = byKey.get(key)

    if (matches === undefined) byKey.set(key, [index])
    else matches.push(index)
  }

  const disabled = new Set<number>()
  const unresolved: UnresolvedSection[] = []

  const positions = entries.map((entry) => {
    const heading = typeof entry === 'string' ? entry : entry.heading
    const matches = byKey.get(sectionKey(heading)) ?? []

    const index =
      typeof entry === 'string'
        ? matches.length === 1
          ? matches[0]
          : undefined
        : matches[entry.occurrence - 1]

    if (index !== undefined) disabled.add(index)
    else if (matches.length === 0) unresolved.push({ entry, reason: 'missing' })
    else
      unresolved.push({
        entry,
        reason: typeof entry === 'string' ? 'ambiguous' : 'out-of-range',
        count: matches.length,
      })

    return index
  })

  return { disabled, positions, unresolved }
}
