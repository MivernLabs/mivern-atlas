import { record } from '../json/index.ts'
import { sectionKey } from '../guidance/index.ts'

// A pack section that a scope turns off. A plain heading names a heading that
// is unique in the pinned pack. A repeated heading needs its 1-based
// occurrence.
export type DisabledSection = string | { heading: string; occurrence: number }

// Disabled sections by pack name, in the order of the scope's packs.
export type DisabledSections = Record<string, DisabledSection[]>

// Read a disabled object for the packs a root or scope selects. Atlas drops
// empty lists and an empty object, so a manifest without toggles has no field.
export function parseDisabled(
  value: unknown,
  packs: Record<string, unknown>,
  label: string,
): DisabledSections | undefined {
  if (!record(value))
    throw new Error(
      `Expected disabled in ${label} to map pack names to lists of section headings.`,
    )

  for (const name of Object.keys(value)) {
    if (!Object.hasOwn(packs, name))
      throw new Error(
        `${label} disables sections of "${name}", which it does not select. Remove that entry from disabled or select the pack.`,
      )
  }

  const entries = Object.keys(packs).flatMap((name) => {
    if (!Object.hasOwn(value, name)) return []

    const sections = parseSections(
      value[name],
      `${label} disabled[${JSON.stringify(name)}]`,
    )

    return sections.length === 0 ? [] : [[name, sections] as const]
  })

  return entries.length === 0 ? undefined : Object.fromEntries(entries)
}

function parseSections(value: unknown, label: string): DisabledSection[] {
  if (!Array.isArray(value))
    throw new Error(`Expected ${label} to be a list of section headings.`)

  const seen = new Set<string>()

  return value.map((entry: unknown) => {
    const section = parseSection(entry, label)

    const key =
      typeof section === 'string'
        ? sectionKey(section)
        : `${sectionKey(section.heading)}\n${section.occurrence}`

    if (seen.has(key))
      throw new Error(
        `${label} lists ${describe(section)} more than once. Keep one entry.`,
      )

    seen.add(key)

    return section
  })
}

function parseSection(entry: unknown, label: string): DisabledSection {
  if (typeof entry === 'string') return entry

  if (
    record(entry) &&
    Object.keys(entry).length === 2 &&
    typeof entry.heading === 'string' &&
    Number.isSafeInteger(entry.occurrence) &&
    Number(entry.occurrence) >= 1
  )
    return { heading: entry.heading, occurrence: Number(entry.occurrence) }

  throw new Error(
    `Invalid disabled section in ${label}. Use a heading string or an object with "heading" and a 1-based "occurrence".`,
  )
}

function describe(section: DisabledSection): string {
  return typeof section === 'string'
    ? JSON.stringify(section)
    : `${JSON.stringify(section.heading)} occurrence ${section.occurrence}`
}
