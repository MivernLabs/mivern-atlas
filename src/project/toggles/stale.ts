import leven from 'leven'
import {
  quoteHeading,
  sectionKey,
  type UnresolvedSection,
} from '../../guidance/index.ts'
import { mark, type OutputPart } from '../../output/index.ts'
import { type ProjectContext, scopedStep } from '../context.ts'
import { type ToggleGroup } from './groups.ts'

// A disabled entry that turns off no section in the pinned version. Atlas
// renders every section it names. A similar heading is only a hint: Atlas
// never applies it.
export type StaleSection = UnresolvedSection & {
  readonly pack: string
  readonly version: string
  readonly folder: string | undefined
  readonly similar: string | undefined
}

export function staleSections({
  folder,
  packs,
  toggles,
}: ToggleGroup): StaleSection[] {
  return Object.entries(toggles).flatMap(([name, { sections, unresolved }]) => {
    const headings = sections.map(({ heading }) => heading)

    return unresolved.map((stale) => ({
      ...stale,
      pack: name,
      version: packs[name]!.pack.version,
      folder,
      similar: similarDisabledHeading(stale, headings),
    }))
  })
}

export function staleSectionProblem(
  context: ProjectContext,
  stale: StaleSection,
): OutputPart[] {
  const { entry } = stale
  const pin = mark('pack', `${stale.pack}@${stale.version}`)

  const label = disabledHeadingLabel(entry)

  if (stale.reason === 'ambiguous')
    return [
      `Disabled section ${label} matches ${stale.count} sections in `,
      pin,
      `, so Atlas renders ${stale.count === 2 ? 'both' : `all ${stale.count}`}. To disable a specific section, clear the entry and run `,
      ...scopedStep(context, 'atlas rules disable', stale.folder),
      ' with --occurrence.',
    ]

  if (stale.reason === 'out-of-range')
    return [
      `Disabled section ${label} is not in `,
      pin,
      `, which has ${stale.count} ${stale.count === 1 ? 'section' : 'sections'} with that heading.`,
    ]

  return [
    `Disabled section ${label} is not in `,
    pin,
    '.',
    ...closestHeadingNote(pin, stale.similar),
  ]
}

export function disabledHeadingLabel(
  entry: UnresolvedSection['entry'],
): string {
  return typeof entry === 'string'
    ? quoteHeading(entry)
    : `${quoteHeading(entry.heading)} (${entry.occurrence})`
}

export function closestHeadingNote(
  pin: OutputPart,
  similar: string | undefined,
): OutputPart[] {
  return similar === undefined
    ? []
    : [' The closest heading in ', pin, ` is ${quoteHeading(similar)}.`]
}

export function similarDisabledHeading(
  { entry, reason }: UnresolvedSection,
  headings: readonly string[],
): string | undefined {
  if (reason !== 'missing') return undefined

  const heading = typeof entry === 'string' ? entry : entry.heading

  return similarHeading(heading, headings)
}

// The closest heading that differs by at most a third of its length, or that
// starts with the entry or the entry starts with. A renamed heading often
// gains or loses words at the end.
export function similarHeading(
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
