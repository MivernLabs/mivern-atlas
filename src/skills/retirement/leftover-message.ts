import { join } from 'node:path'
import {
  mark,
  scopedCommandParts,
  type OutputPart,
} from '../../output/index.ts'
import { isUnresolvable, type PathValue } from '../../files/index.ts'
import { AtlasError } from '../../errors/index.ts'
import { type SkillScope } from '../state/index.ts'
import { deleteAdvice, unprovenReasons } from '../kept-copy.ts'
import { type SourceFolders } from '../source-holders.ts'
import {
  afterLoadStop,
  blockedRetirementAdvice,
  failedSkillNote,
  recordStopNote,
  syncEffect,
} from '../sync-advice.ts'
import { editedCopy } from '../removal/candidates.ts'
import { marker } from '../resources.ts'
import { missingBundleMessage, pinnedFiles } from '../ownership.ts'
import { editedMarkerNotice } from '../marker-messages.ts'
import { type ObsoleteCopy } from './retire.ts'
import { type RetirementCheck } from './check.ts'
import {
  retiringHeldSourceMessage,
  unselectedHeldSourceMessage,
} from './held-source-message.ts'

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
  adopted?: boolean
  hasRecord?: boolean
  markerIssue?: string | undefined
  syncStops: boolean
  loadStop?: readonly string[]
  flags: string | undefined
  retired: ReturnType<RetirementCheck['retire']>
  sources?: SourceFolders
}): OutputPart[] {
  const {
    root,
    scope,
    name,
    copy,
    pending,
    replaced,
    adopted,
    hasRecord,
    markerIssue,
    syncStops,
    loadStop,
    flags,
    retired,
    sources,
  } = options

  const named = ['Skill copy "', mark('skill', name), '"']

  const recorded = [
    ...named,
    replaced
      ? " is in a folder the skill is no longer selected for. The folder differs from this machine's install record"
      : ` is in a folder the skill is no longer selected for. This machine's install record shows that Atlas ${adopted ? 'adopted' : 'created'} it`,
  ]

  const sync = mark('command', 'atlas sync')

  const markerEntry = markerIssue
    ? 'a .atlas-skill.json entry'
    : 'an Atlas ownership file'

  const unselected = [
    ...named,
    ` holds ${markerEntry}, but the skill is not selected for this folder.`,
  ]

  const issue = markerIssue ? [' ', markerIssue] : []

  const retirement =
    retired && retired !== 'failed' && 'copy' in retired
      ? retired.copy
      : undefined

  const unproven =
    adopted === true ||
    retirement?.adopted === true ||
    retirement?.skip === unprovenReasons.unrecorded ||
    (markerIssue !== undefined && !hasRecord)

  const heldRetiring = retiringHeldSourceMessage({
    copy,
    retirement,
    sources,
    prefix: retirement && !unproven ? [...recorded, '.'] : unselected,
    issue,
    pending,
    blocked: retired !== 'failed' ? retired?.blocked : undefined,
    syncStops,
    loadStop,
    flags,
  })

  if (heldRetiring !== undefined) return heldRetiring

  if (pending) {
    return [
      ...unselected,
      ...issue,
      ' ',
      ...(syncStops
        ? recordStopNote(" before it finishes this copy's recorded removal")
        : loadStop?.length
          ? [
              ...afterLoadStop(loadStop),
              ...scopedCommandParts('atlas sync', flags),
              " finishes this copy's recorded removal.",
              ...failedSkillNote(),
            ]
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
      ...issue,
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
      ...issue,
      ' ',
      ...syncEffect({
        effect: `drops the install record and leaves the folder in place because ${replacement.skip}.`,
        syncStops,
        loadStop,
        flags,
      }),
      ...(syncStops ? [] : (replacement.advice ?? [])),
    ]
  }

  if (retired?.blocked) {
    const knownKept = unproven || markerIssue !== undefined

    const effect =
      replaced || editedMarker
        ? 'drops the install record'
        : 'moves or removes it'

    return [
      ...(knownKept && (!adopted || retirement !== undefined)
        ? unselected
        : [...recorded, '.']),
      ...issue,
      ...(knownKept && retirement
        ? [
            ' After the stop is fixed, ',
            sync,
            ` keeps the copy because ${keptReason(retirement, copy, root, scope)}.`,
          ]
        : []),
      ' ',
      ...blockedRetirementAdvice({
        effect: knownKept ? 'checks this copy for retirement' : effect,
        reason: retired.blocked,
        syncStops,
        loadStop,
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
        ...syncEffect({
          effect: 'moves or removes it.',
          syncStops,
          loadStop,
          flags,
        }),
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
      ...(unproven ? [...unselected, ' '] : [...recorded, ', but ']),
      sync,
      ` keeps it because ${keptReason(retired.copy, copy, root, scope)}.`,
      ...issue,
      ...(retired.copy.advice ?? []),
    ]
  }

  const heldUnselected = unselectedHeldSourceMessage({
    copy,
    sources,
    unselected,
    issue,
  })

  if (heldUnselected !== undefined) return heldUnselected

  let edited: boolean

  try {
    edited = markerIssue === undefined && editedCopy(copy, scope === 'user')
  } catch (error) {
    if (
      !isUnresolvable(error) &&
      !(error instanceof AtlasError && error.code === 'read-refused')
    ) {
      throw error
    }

    return [
      ...unselected,
      ' Atlas cannot verify what the copy holds and gives no delete command.',
    ]
  }

  return [
    ...unselected,
    ...issue,
    ' Atlas did not delete it because it cannot show that it created it on this machine.',
    ...(edited
      ? [' The copy has local edits. Back it up before you delete it.']
      : []),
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

  return editedCopy(copy, scope === 'user', () =>
    pinnedFiles(root, retired.pin),
  )
    ? 'it has local edits. Back it up before you delete it'
    : 'its ownership could not be verified'
}
