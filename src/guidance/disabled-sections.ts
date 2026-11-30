import { type DisabledSection } from '../manifest/index.ts'
import { type PackSection, packSections, sectionKey } from './pack-sections/index.ts'
import { normalize } from './sections.ts'

// A titled pack section with its place among sections of the same heading.
// The occurrence is set only for a heading that the pack repeats.
export type KeyedSection = {
  readonly heading: string
  readonly occurrence: number | undefined
  readonly text: string
}

// An entry that names no section in the pinned version, or a heading that
// the version repeats without an occurrence. Atlas renders the section.
export type UnresolvedSection = {
  readonly entry: DisabledSection
  readonly reason: 'missing' | 'ambiguous'
}

function keyedSections(sections: readonly PackSection[]): {
  intro: string
  sections: KeyedSection[]
} {
  const titled = sections.filter(
    (section): section is PackSection & { heading: string } =>
      section.heading !== undefined,
  )

  const totals = new Map<string, number>()

  for (const { heading } of titled) {
    const key = sectionKey(heading)
    totals.set(key, (totals.get(key) ?? 0) + 1)
  }

  const seen = new Map<string, number>()

  const keyed = titled.map(({ heading, text }) => {
    const key = sectionKey(heading)
    const occurrence = (seen.get(key) ?? 0) + 1

    seen.set(key, occurrence)

    return {
      heading,
      occurrence: totals.get(key)! > 1 ? occurrence : undefined,
      text,
    }
  })

  const intro = sections[0]?.heading === undefined ? sections[0]!.text : ''

  return { intro, sections: keyed }
}

// A pack's sections as Atlas renders them, with the ones that entries turn
// off by index.
export function packToggles(
  markdown: string,
  entries: readonly DisabledSection[],
) {
  const text = normalize(markdown).trim()
  const { intro, sections } = keyedSections(packSections(text))

  return {
    text,
    intro,
    sections,
    ...resolveDisabledSections(sections, entries),
  }
}

// The sections that entries turn off, by index into the keyed sections.
function resolveDisabledSections(
  sections: readonly KeyedSection[],
  entries: readonly DisabledSection[],
): { disabled: Set<number>; unresolved: UnresolvedSection[] } {
  const disabled = new Set<number>()
  const unresolved: UnresolvedSection[] = []

  for (const entry of entries) {
    const heading = typeof entry === 'string' ? entry : entry.heading
    const key = sectionKey(heading)

    const matches = sections.flatMap((section, index) =>
      sectionKey(section.heading) === key ? [index] : [],
    )

    if (typeof entry !== 'string') {
      const index = matches[entry.occurrence - 1]

      if (index === undefined) unresolved.push({ entry, reason: 'missing' })
      else disabled.add(index)

      continue
    }

    if (matches.length === 1) disabled.add(matches[0]!)
    else
      unresolved.push({
        entry,
        reason: matches.length === 0 ? 'missing' : 'ambiguous',
      })
  }

  return { disabled, unresolved }
}

// One comment line after a pack's marker. Each heading is a JSON string, and
// Atlas writes "--" for "--", so a heading cannot close the comment.
export function disabledComment(sections: readonly KeyedSection[]): string {
  const headings = sections.map(({ heading, occurrence }) => {
    const quoted = JSON.stringify(heading).replaceAll('--', '-\\u002d')

    return occurrence === undefined ? quoted : `${quoted} (${occurrence})`
  })

  return `<!-- disabled: ${headings.join(', ')} -->`
}
