import { type Pack } from '../../catalog/index.ts'
import {
  resolvePackToggles,
  type UnresolvedSection,
} from '../../guidance/index.ts'
import { type DisabledSection } from '../../manifest/index.ts'
import { mark, type OutputLine, type OutputPart } from '../../output/index.ts'
import { type ProjectContext } from '../context.ts'
import { toggleWarning } from './fix.ts'
import {
  closestHeadingNote,
  disabledHeadingLabel,
  similarDisabledHeading,
} from './stale.ts'

type ShiftedSection = {
  reason: 'shifted'
  entry: DisabledSection
  before: number
  after: number
  previouslyResolved: boolean
}

export type DisabledChange =
  (UnresolvedSection & { similar: string | undefined }) | ShiftedSection

type Entry = { heading: string; occurrence: number | null }

export function disabledChanges(
  before: Pack,
  after: Pack,
  entries: readonly DisabledSection[] | undefined,
): DisabledChange[] | undefined {
  if (entries === undefined || before.version === after.version)
    return undefined

  const previous = resolvePackToggles(before.markdown, entries)
  const next = resolvePackToggles(after.markdown, entries)

  const unresolved = new Map(
    next.unresolved.map((stale) => [stale.entry, stale]),
  )

  const headings = next.sections.map(({ heading }) => heading)
  const changes: DisabledChange[] = []

  for (const [index, entry] of entries.entries()) {
    const stale = unresolved.get(entry)

    if (stale !== undefined) {
      changes.push({
        ...stale,
        similar: similarDisabledHeading(stale, headings),
      })

      continue
    }

    if (typeof entry === 'string') continue

    const oldCount = previous.matchCounts[index]!
    const newCount = next.matchCounts[index]!

    if (oldCount !== newCount && Math.max(oldCount, newCount) > 1)
      changes.push({
        reason: 'shifted',
        entry,
        before: oldCount,
        after: newCount,
        previouslyResolved: previous.positions[index] !== undefined,
      })
  }

  return changes.length === 0 ? undefined : changes
}

export function disabledChangesJson(changes: readonly DisabledChange[]): {
  missing: Entry[]
  ambiguous: Entry[]
  shifted: Entry[]
} {
  const result: ReturnType<typeof disabledChangesJson> = {
    missing: [],
    ambiguous: [],
    shifted: [],
  }

  for (const { reason, entry } of changes) {
    const group = reason === 'out-of-range' ? 'missing' : reason

    const value =
      typeof entry === 'string' ? { heading: entry, occurrence: null } : entry

    result[group].push(value)
  }

  return result
}

export function disabledChangeNotes(
  after: Pack,
  changes: readonly DisabledChange[] | undefined,
): OutputPart[][] {
  return (changes ?? []).map((change) => {
    const label = `disabled ${disabledHeadingLabel(change.entry)}`
    const version = after.version

    switch (change.reason) {
      case 'missing':
        return [
          `${label} not in ${version}.`,
          ...closestHeadingNote(
            mark('pack', `${after.name}@${version}`),
            change.similar,
          ),
        ]
      case 'out-of-range':
        return [
          `${label} not in ${version}, which has ${change.count} ${change.count === 1 ? 'section' : 'sections'} with that heading.`,
        ]
      case 'ambiguous':
        return [`${label} matches ${change.count} sections in ${version}.`]
      case 'shifted':
        return [
          `${label} ${shiftedEffect(change)} ${version}.`,
          copiesChanged(change),
        ]
    }
  })
}

export function shiftedWarnings(
  context: ProjectContext,
  after: Pack,
  folder: string | undefined,
  changes: readonly DisabledChange[] | undefined,
): OutputLine[] {
  return (changes ?? []).flatMap((change) =>
    change.reason === 'shifted'
      ? [
          toggleWarning(
            context,
            { pack: after.name, folder, entry: change.entry },
            [
              `Disabled section ${disabledHeadingLabel(change.entry)} ${shiftedEffect(change)} `,
              mark('pack', `${after.name}@${after.version}`),
              '.',
              copiesChanged(change),
            ],
          ),
        ]
      : [],
  )
}

function shiftedEffect({ previouslyResolved }: ShiftedSection): string {
  return previouslyResolved
    ? 'may refer to a different section in'
    : 'now matches a section in'
}

function copiesChanged({ before, after }: ShiftedSection): string {
  return ` The number of sections with that heading changed from ${before} to ${after}.`
}
