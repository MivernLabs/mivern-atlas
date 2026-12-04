import { join } from 'node:path'
import {
  mark,
  scopedCommandParts,
  toned,
  type OutputLine,
  type OutputPart,
} from '../../output/index.ts'
import { portablePath } from '../../files/index.ts'
import { editedMarkerNotice } from '../marker-messages.ts'
import { marker } from '../resources.ts'
import { unprovenStaging } from '../unproven-staging.ts'
import {
  stagedSourceRestore,
  unpinnedSourceAdvice,
} from '../unpinned-sources.ts'
import { type KeptCopy } from './copy-plan.ts'
import { type RemovalPlan, type planRemoval } from './plan.ts'
import { type RemovalStep } from './step.ts'
import { type RemovalJournal } from './copy.ts'

// Why recovery drops a journal that a copied project or profile carried.
export const copiedReason =
  'its staging folder is not the one this machine created, as in a copied project or profile'

export function stagedRemovalAdvice(
  { route, staging }: Pick<RemovalJournal, 'route' | 'staging'>,
  step: Extract<RemovalStep, { action: 'restore-source' }>,
  flags: string | undefined,
  after: readonly OutputPart[] = [],
): OutputPart[] {
  const removal = {
    previous: join(staging, 'previous'),
    destination: route.destination,
    destinationPresent: step.destinationPresent,
  }

  if (step.sources.length > 0) {
    return unpinnedSourceAdvice(step.sources, flags, { removal, after })
  }

  return [
    ...stagedSourceRestore(removal, after),
    'Then run ',
    ...scopedCommandParts('atlas sync', flags),
    '.',
  ]
}

// What recovery and skill remove say about a journaled removal.
export function removalMessage(
  { route, staging, advice }: RemovalJournal & { advice?: OutputPart[] },
  step: RemovalStep,
  dryRun: boolean,
  flags: string | undefined,
): OutputLine {
  const copy = mark('path', portablePath(route.destination))

  if (step.action === 'restore-source') {
    return toned(
      'warning',
      stagedRemovalAdvice({ route, staging }, step, flags),
    )
  }

  if (step.action === 'discard')
    return discardMessage(
      ['the record of an interrupted removal that had not started at ', copy],
      { staging, advice },
      dryRun,
    )

  if (step.action === 'disown')
    return discardMessage(
      [
        'the record of an interrupted removal of skill copy at ',
        copy,
        ` because ${copiedReason}`,
      ],
      { staging, advice: step.advice },
      dryRun,
    )

  if (step.action === 'keep') {
    const unmarked = step.unmark
      ? ` ${dryRun ? 'Would remove' : 'Removed'} the ${marker} file that Atlas added to it.`
      : ''

    return toned('warning', [
      `${dryRun ? 'Would keep' : 'Kept'} skill copy at `,
      copy,
      ` from an interrupted removal${step.reason === undefined ? '.' : ` because ${step.reason}.`}${unmarked}`,
      ...(step.advice ?? []),
    ])
  }

  if (step.action === 'drop')
    return toned('warning', [
      `${dryRun ? 'Would drop' : 'Dropped'} the record of an interrupted removal of skill copy at `,
      copy,
      ` because its staging folder is gone. ${dryRun ? 'Would leave' : 'Left'} the folder at that path as it is.`,
    ])

  return toned(step.leaves ? 'warning' : 'success', [
    `${dryRun ? 'Would finish' : 'Finished'} interrupted removal of skill copy at `,
    copy,
    '.',
    step.leaves
      ? ` ${dryRun ? 'Would leave' : 'Left'} what now sits at that path as it is.`
      : '',
  ])
}

// Recovery keeps any entry it cannot remove with rmdir.
export function discardMessage(
  record: OutputPart[],
  { staging, advice }: { staging: string; advice?: OutputPart[] },
  dryRun: boolean,
): OutputLine {
  const found = unprovenStaging(staging)

  const discarded = [
    `${dryRun ? 'Would discard' : 'Discarded'} `,
    ...record,
    '.',
  ]

  if (found === 'file' || found === 'link' || found === 'entry') {
    return toned('warning', [
      ...discarded,
      ` ${dryRun ? 'Would leave' : 'Left'} the ${found} at `,
      mark('path', portablePath(staging)),
      ' in place.',
    ])
  }

  if (advice !== undefined)
    return toned('warning', [
      ...discarded,
      ` ${dryRun ? 'Would leave' : 'Left'} the folder `,
      mark('path', portablePath(staging)),
      ' because Atlas cannot show that it created it.',
      ...advice,
    ])

  return toned('info', [
    ...discarded,
    found === 'empty'
      ? ` ${dryRun ? 'Would remove' : 'Removed'} its empty staging folder.`
      : '',
  ])
}

// What a removal reports when nothing is left to remove, as when sync
// already finished an interrupted removal before this rerun.
export function finishedMessage(
  name: string,
  label: string,
  plan: Exclude<ReturnType<typeof planRemoval>, RemovalPlan>,
): OutputLine {
  if (plan.kind === 'absent')
    return [
      'Skill ',
      mark('skill', name),
      ` has no selection or lock entry in this ${label}, so its removal is complete.`,
    ]

  const stays =
    plan.hosts.length > 0
      ? ` It stays selected for ${plan.hosts.join(', ')}.`
      : ''

  return [
    'Skill ',
    mark('skill', name),
    ` is not selected for ${plan.absent.join(', ')}, so its removal for ${plan.absent.length > 1 ? 'them' : 'it'} is complete.${stays}`,
  ]
}

export function absentMessages(name: string, absent: string[]): OutputLine[] {
  return absent.length === 0
    ? []
    : [
        [
          'Skill ',
          mark('skill', name),
          ` is not selected for ${absent.join(', ')}, so its removal for ${absent.length > 1 ? 'them' : 'it'} is complete.`,
        ],
      ]
}

export function keptMessage(
  {
    copy,
    reason,
    unmark,
    editedMarker,
    leftEditedMarker,
    markerIssue,
    advicePath,
    advice,
  }: KeptCopy,
  dryRun: boolean,
): OutputLine {
  if (editedMarker) {
    return toned('warning', [
      editedMarkerNotice(join(advicePath ?? copy.destination, marker), dryRun),
      ...(advice ?? []),
    ])
  }

  const ownership = unmark
    ? ` ${dryRun ? 'Would remove' : 'Removed'} the ${marker} file that Atlas added to it.`
    : leftEditedMarker
      ? ` ${dryRun ? 'Would leave' : 'Left'} its ${marker} file because it differs from the file Atlas writes for this copy.`
      : ''

  return toned('warning', [
    `${dryRun ? 'Would keep' : 'Kept'} skill copy at `,
    mark('path', portablePath(copy.destination)),
    `${reason === undefined ? '.' : ` because ${reason}.`}${ownership}`,
    ...(markerIssue ? [' ', markerIssue] : []),
    ...(advice ?? []),
  ])
}
