import {
  mark,
  scopedCommandWithParts,
  toned,
  type OutputLine,
} from '../../output/index.ts'
import { portablePath } from '../../files/index.ts'
import {
  copiedReason,
  discardMessage,
  removalMessage,
} from '../removal/index.ts'
import { type Recovery } from './recovery.ts'

export function recoveryMessage(
  entry: Recovery,
  dryRun: boolean,
  flags: string | undefined,
): OutputLine {
  const { transaction, staging, route, backup, published } = entry

  if (entry.removal) return removalMessage(entry, entry.removal, dryRun, flags)

  const copy = mark('path', portablePath(route.destination))

  if (entry.copied)
    return discardMessage(
      [
        'the record of an interrupted install at ',
        copy,
        ` because ${copiedReason}`,
      ],
      entry,
      dryRun,
    )

  // Without a staging identity, Atlas cannot show that it created the folder
  // at the staging path, so recovery removes it only while it is empty.
  if (transaction.identity === undefined && !transaction.adoption)
    return discardMessage(
      ['the record of an interrupted install at ', copy],
      entry,
      dryRun,
    )

  if (entry.resume)
    return toned('success', [
      `${dryRun ? 'Would finish' : 'Finished'} interrupted in-place update of skill copy at `,
      copy,
      '.',
    ])

  if (transaction.adoption) {
    return toned('info', [
      `${dryRun ? 'Would verify' : 'Verified'} interrupted skill adoption at `,
      copy,
      '. Rerun ',
      ...scopedCommandWithParts('atlas skill add', flags, [
        'the same source',
        'hosts',
      ]),
      ' if the selection was not saved.',
    ])
  }

  if (published)
    return toned('success', [
      `${dryRun ? 'Would recover' : 'Recovered'} recorded skill publication at `,
      copy,
      '.',
    ])

  return toned(
    'success',
    backup
      ? [
          `${dryRun ? 'Would restore' : 'Restored'} interrupted skill backup to `,
          copy,
          '.',
        ]
      : [
          `${dryRun ? 'Would clean' : 'Cleaned'} recorded skill staging at `,
          mark('path', portablePath(staging)),
          '.',
        ],
  )
}
