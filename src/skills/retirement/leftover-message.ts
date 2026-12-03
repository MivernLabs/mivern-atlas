import { join } from 'node:path'
import {
  mark,
  scopedCommandParts,
  type OutputPart,
} from '../../output/index.ts'
import { type PathValue } from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { deleteAdvice, heldSource, unprovenReasons } from '../kept-copy.ts'
import { unpinnedSourceAdvice, unpinnedSourceAt } from '../unpinned-sources.ts'
import {
  blockedRetirementAdvice,
  failedSkillNote,
  recordStopNote,
  syncEffect,
} from '../sync-advice.ts'
import { editedCopy } from '../removal/candidates.ts'
import { marker } from '../resources.ts'
import {
  editedMarkerNotice,
  missingBundleMessage,
  pinnedFiles,
} from '../ownership.ts'
import { type ObsoleteCopy } from './retire.ts'
import { type RetirementCheck } from './check.ts'

// The doctor warning message for a leftover skill copy, describing whether
// sync removes, moves, or keeps it and giving a delete command when Atlas
// cannot show that it created the copy on this machine.
export function leftoverMessage(options: {
  root: PathValue
  scope: SkillScope
  name: string
  copy: string
  pending: boolean
  replaced?: boolean
  syncStops: boolean
  flags: string | undefined
  retired: ReturnType<RetirementCheck['retire']>
  sources?: ReadonlySet<string>
}): OutputPart[] {
  const {
    root,
    scope,
    name,
    copy,
    pending,
    replaced,
    syncStops,
    flags,
    retired,
    sources,
  } = options

  const named = ['Skill copy "', mark('skill', name), '"']

  const recorded = [
    ...named,
    replaced
      ? " is in a folder the skill is no longer selected for. The folder differs from this machine's install record"
      : " is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it",
  ]

  const sync = mark('command', 'atlas sync')

  const unselected = [
    ...named,
    ' holds an Atlas ownership file, but the skill is not selected for this folder.',
  ]

  const retiring =
    retired && retired !== 'failed' && 'copy' in retired
      ? retired.copy
      : undefined

  const unpinned = retiring?.unpinnedSources?.length
    ? retiring.unpinnedSources
    : unpinnedSourceAt(copy, sources ?? new Set())

  if (unpinned.length > 0) {
    const prefix = retiring ? [...recorded, '. '] : [...unselected, ' ']

    if (retired !== 'failed' && retired?.blocked) {
      return [
        ...prefix,
        ...blockedRetirementAdvice({
          effect: 'checks the old copy',
          reason: retired.blocked,
          syncStops,
          flags,
          next: unpinnedSourceAdvice(unpinned, flags, { oldCopy: true }),
        }),
      ]
    }

    return [
      ...prefix,
      ...(pending ? ['This copy has a recorded removal. '] : []),
      ...unpinnedSourceAdvice(unpinned, flags, { syncStops }),
    ]
  }

  if (pending) {
    return [
      ...unselected,
      ' ',
      ...(syncStops
        ? recordStopNote(" before it finishes this copy's recorded removal")
        : [
            'Run ',
            ...scopedCommandParts('atlas sync', flags),
            ' to finish its recorded removal.',
            ...failedSkillNote(),
          ]),
    ]
  }

  if (retired === 'failed') {
    return [
      ...recorded,
      '. ',
      sync,
      ' handles it once the failure above is fixed.',
    ]
  }

  const replacement =
    retired &&
    'copy' in retired &&
    retired.copy.skip === unprovenReasons.replaced
      ? retired.copy
      : undefined

  const editedMarker = retired && 'copy' in retired && retired.copy.editedMarker

  if (replacement && !retired?.blocked) {
    return [
      ...unselected,
      ' ',
      ...syncEffect(
        `drops the install record and leaves the folder in place because ${replacement.skip}.`,
        syncStops,
        flags,
      ),
      ...(syncStops ? [] : (replacement.advice ?? [])),
    ]
  }

  if (retired?.blocked) {
    return [
      ...recorded,
      '. ',
      ...blockedRetirementAdvice({
        effect:
          replaced || editedMarker
            ? 'drops the install record'
            : 'moves or removes it',
        reason: retired.blocked,
        syncStops,
        flags,
      }),
      ...(editedMarker
        ? [' ', editedMarkerNotice(join(retired.copy.destination, marker))]
        : []),
    ]
  }

  if (retired && 'copy' in retired) {
    if (retired.copy.editedMarker) {
      return [
        editedMarkerNotice(join(retired.copy.destination, marker)),
        ...(retired.copy.advice ?? []),
      ]
    }

    if (retired.copy.removable)
      return [
        ...recorded,
        '. ',
        ...syncEffect('moves or removes it.', syncStops, flags),
      ]

    if (!retired.copy.skip && retired.missingBundle)
      return [
        ...recorded,
        `. ${missingBundleMessage} `,
        sync,
        ' checks the copy again after it loads the skill.',
        ...(retired.copy.advice ?? []),
      ]

    return [
      ...recorded,
      ', but ',
      sync,
      ` keeps it because ${keptReason(retired.copy, copy, root, scope)}.`,
      ...(retired.copy.advice ?? []),
    ]
  }

  const held = sources && heldSource(copy, undefined, sources)

  if (held?.kind === 'known')
    return [...unselected, ` Atlas did not delete it because ${held.reason}.`]

  return [
    ...unselected,
    ' Atlas did not delete it because it cannot show that it created it on this machine.',
    ...deleteAdvice(root, scope, copy),
  ]
}

// Why sync keeps a copy it retires, as sync's own message says it.
function keptReason(
  retired: ObsoleteCopy,
  copy: string,
  root: PathValue,
  scope: SkillScope,
): string {
  if (retired.skip) return retired.skip
  if (retired.foreignMarker) return 'its ownership could not be verified'

  return editedCopy(copy, scope === 'user', () =>
    pinnedFiles(root, retired.pin),
  )
    ? 'it has local edits. Back it up before you delete it'
    : 'its ownership could not be verified'
}
