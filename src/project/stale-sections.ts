import leven from 'leven'
import { shellWord } from '../files/index.ts'
import {
  packToggles,
  sectionKey,
  type UnresolvedSection,
} from '../guidance/index.ts'
import {
  type DisabledSections,
  type Manifest,
  type PackGroups,
  type Selection,
} from '../manifest/index.ts'
import {
  mark,
  toned,
  type OutputLine,
  type OutputPart,
} from '../output/index.ts'
import { type ProjectContext, scopeFlags } from './context.ts'

// A disabled entry that the pinned version cannot resolve. Atlas renders the
// section and names the entry. A similar heading is only a hint: Atlas never
// applies it.
export type StaleSection = UnresolvedSection & {
  readonly pack: string
  readonly version: string
  readonly folder: string | undefined
  readonly similar: string | undefined
}

export function staleSections(
  packs: Record<string, Selection>,
  disabled: DisabledSections | undefined,
  folder?: string,
): StaleSection[] {
  return Object.entries(disabled ?? {}).flatMap(([name, entries]) => {
    const selection = packs[name]

    if (selection === undefined) return []

    const { markdown, version } = selection.pack
    const { sections, unresolved } = packToggles(markdown, entries)
    const headings = sections.map(({ heading }) => heading)

    return unresolved.map((stale) => {
      const similar =
        stale.reason === 'missing'
          ? similarHeading(entryHeading(stale), headings)
          : undefined

      return {
        ...stale,
        pack: name,
        version,
        folder,
        similar,
      }
    })
  })
}

// Stale entries at the root and in each scope that resolved.
export function staleManifestSections(
  manifest: Manifest,
  resolved: PackGroups<Selection>,
): StaleSection[] {
  return [
    ...staleSections(resolved.packs, manifest.disabled),
    ...Object.entries(resolved.scopes ?? {}).flatMap(([folder, { packs }]) =>
      staleSections(packs, manifest.scopes?.[folder]?.disabled, folder),
    ),
  ]
}

export function staleSectionProblem(stale: StaleSection): OutputPart[] {
  const { entry } = stale

  const heading =
    typeof entry === 'string'
      ? JSON.stringify(entry)
      : `${JSON.stringify(entry.heading)} (${entry.occurrence})`

  const pin = mark('pack', `${stale.pack}@${stale.version}`)

  if (stale.reason === 'ambiguous')
    return [
      `Disabled section ${heading} matches more than one section in `,
      pin,
      ', so Atlas renders them.',
    ]

  return [
    `Disabled section ${heading} is not in `,
    pin,
    '.',
    ...(stale.similar === undefined
      ? []
      : [` New in ${stale.version}: ${JSON.stringify(stale.similar)}.`]),
  ]
}

// The command that drops the entry from disabled.
export function staleSectionAction(
  context: ProjectContext,
  stale: StaleSection,
): OutputPart[] | undefined {
  const flags = scopeFlags(context)
  const pack = shellWord(stale.pack)
  const heading = shellWord(entryHeading(stale))
  const folder = stale.folder === undefined ? '' : shellWord(stale.folder)

  if ([flags, pack, heading, folder].includes(undefined)) return undefined

  const path = folder === '' ? '' : ` --path ${folder}`

  return [
    'Run ',
    mark('command', `atlas rules enable ${pack} ${heading}${path}${flags}`),
    ' to remove the entry.',
  ]
}

export function staleSectionWarnings(
  context: ProjectContext,
  stale: readonly StaleSection[],
): OutputLine[] {
  const flags = scopeFlags(context)
  const doctor = flags === undefined ? undefined : `atlas doctor${flags}`

  return stale.map((entry) =>
    toned('warning', [
      ...(entry.folder === undefined ? [] : [mark('path', entry.folder), ': ']),
      ...staleSectionProblem(entry),
      ...(doctor === undefined
        ? []
        : [
            ' Run ',
            mark('command', doctor),
            ' to see how to remove the entry.',
          ]),
    ]),
  )
}

// The closest heading that differs by at most a third of its length, or that
// starts with the entry or the entry starts with. A renamed heading often
// gains or loses words at the end.
function similarHeading(
  heading: string,
  headings: readonly string[],
): string | undefined {
  const key = sectionKey(heading)
  let best: { heading: string; distance: number } | undefined

  for (const candidate of headings) {
    const other = sectionKey(candidate)
    const distance = leven(key, other)
    const limit = Math.floor(Math.max(key.length, other.length) / 3)

    const prefix =
      key !== '' && (other.startsWith(key) || key.startsWith(other))

    if (other === '' || other === key || (distance > limit && !prefix)) continue
    if (best === undefined || distance < best.distance)
      best = { heading: candidate, distance }
  }

  return best?.heading
}

function entryHeading({ entry }: UnresolvedSection): string {
  return typeof entry === 'string' ? entry : entry.heading
}
