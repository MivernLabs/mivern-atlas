import { AtlasError, suggest } from '../../errors/index.ts'
import {
  packToggles,
  quoteHeading,
  sectionKey,
  type KeyedSection,
} from '../../guidance/index.ts'
import { type DisabledSection } from '../../manifest/index.ts'
import { mark, type OutputPart } from '../../output/index.ts'
import { type ProjectContext, scopedStep } from '../context.ts'
import { similarHeading } from './stale.ts'

export type ToggleRequest = {
  readonly pack: string
  readonly heading: string
  readonly occurrence: number | undefined
  readonly enabled: boolean
  readonly folder: string | undefined
}

type Edit = {
  readonly entries: readonly DisabledSection[]
  readonly section: KeyedSection | undefined
}

const listSections = [
  'Run ',
  mark('command', 'atlas rules'),
  ' to list the sections.',
]

export function editDisabled(
  context: ProjectContext,
  request: ToggleRequest,
  pack: { version: string; markdown: string },
  entries: readonly DisabledSection[],
): Edit {
  const { heading, occurrence, enabled } = request
  const key = sectionKey(heading)
  const { sections, positions } = packToggles(pack.markdown, entries)
  const name = `${request.pack} ${pack.version}`

  const matches = sections.filter(
    (section) => sectionKey(section.heading) === key,
  )

  // Match the stored form first so an orphan can be cleared after a pack update.
  const exact = entries.findIndex((entry) =>
    typeof entry === 'string'
      ? occurrence === undefined && sectionKey(entry) === key
      : entry.occurrence === occurrence && sectionKey(entry.heading) === key,
  )

  if (enabled && exact !== -1) {
    const position = positions[exact]

    return {
      entries: entries.filter((_, index) => index !== exact),
      section: position === undefined ? undefined : sections[position],
    }
  }

  if (matches.length === 0) {
    const headings = new Map(
      sections.map(({ heading }) => [sectionKey(heading), heading]),
    )

    const closest = similarHeading(heading, [...headings.values()])

    const candidates = suggest(key, headings.keys()).map((candidate) =>
      headings.get(candidate)!,
    )

    if (candidates.length === 0 && closest !== undefined)
      candidates.push(closest)

    throw new AtlasError(
      'unknown-rule-section',
      `${name} has no section ${quoteHeading(heading)}.`,
      {
        suggestions: candidates.map(quoteHeading),
        next: [listSections],
      },
    )
  }

  if (occurrence === undefined && matches.length > 1)
    throw new AtlasError(
      'ambiguous-rule-section',
      `${name} has ${matches.length} sections named ${quoteHeading(heading)}.`,
      { next: [occurrenceHint(matches.length)] },
    )

  const section = matches[(occurrence ?? 1) - 1]

  if (section === undefined)
    throw new AtlasError(
      'unknown-rule-occurrence',
      `${name} has no occurrence ${occurrence} of ${quoteHeading(heading)}.`,
      { next: [occurrenceHint(matches.length)] },
    )

  const existing = positions.indexOf(sections.indexOf(section))

  if (enabled)
    return {
      section,
      entries:
        existing === -1
          ? entries
          : entries.filter((_, index) => index !== existing),
    }

  if (existing !== -1) return { section, entries }

  const ambiguous =
    matches.length > 1 &&
    entries.some(
      (entry) => typeof entry === 'string' && sectionKey(entry) === key,
    )

  if (ambiguous)
    throw new AtlasError(
      'ambiguous-disabled-entry',
      `The disabled entry for ${quoteHeading(heading)} has no occurrence.`,
      {
        next: [
          [
            'Clear it with ',
            ...scopedStep(context, 'atlas rules enable', request.folder),
            ' without --occurrence, then disable the occurrence you want.',
          ],
        ],
      },
    )

  const entry = disabledEntry(section, entries)

  return { section, entries: [...entries, entry] }
}

export function disabledEntry(
  section: KeyedSection,
  entries: readonly DisabledSection[],
): DisabledSection {
  const key = sectionKey(section.heading)

  const numbered = entries.some(
    (entry) => typeof entry !== 'string' && sectionKey(entry.heading) === key,
  )

  return section.occurrence === undefined && !numbered
    ? section.heading
    : { heading: section.heading, occurrence: section.occurrence ?? 1 }
}

function occurrenceHint(count: number): OutputPart[] {
  if (count > 2)
    return [
      'Add ',
      mark('command', '--occurrence'),
      ` with a number from 1 to ${count}.`,
    ]

  return [
    'Add ',
    mark('command', '--occurrence 1'),
    ...(count === 2 ? [' or ', mark('command', '--occurrence 2')] : []),
    '.',
  ]
}
