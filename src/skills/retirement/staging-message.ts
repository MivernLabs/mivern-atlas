import {
  type OutputPart,
  mark,
  scopedCommandParts,
} from '../../output/index.ts'
import {
  type JournalStaging,
  type UnreadableRecord,
} from '../journal-records.ts'
import { type UnprovenStaging } from '../unproven-staging.ts'
import { failedSkillNote, syncEffect } from '../sync-advice.ts'

// The doctor warning message for a scanned staging folder.
export function stagingMessage(options: {
  unread: UnreadableRecord | undefined
  journal: JournalStaging | undefined
  found: UnprovenStaging
  advice: OutputPart[]
  restoreSource?: 'lock' | 'removal'
  syncStops: boolean
  flags: string | undefined
  label: (file: string) => string
}): OutputPart[] {
  const {
    unread,
    journal,
    found,
    advice,
    restoreSource,
    syncStops,
    flags,
    label,
  } = options

  if (unread !== undefined) {
    return [
      `This staging folder belongs to skill ${unread.kind} record ${label(unread.record)}. Atlas cannot verify that record. The folder may hold the skill copy. Atlas prints no command to delete the folder.`,
    ]
  }

  if (journal === undefined) {
    return [
      'Skill staging directory is left from an interrupted run. Confirm no Atlas process is running.',
      ...advice,
    ]
  }

  if (journal.action !== 'recover')
    return droppedMessage({ journal, found, advice, syncStops, flags })

  if (journal.stopped !== undefined) {
    return [
      `Skill staging directory belongs to a recorded ${journal.kind} that `,
      mark('command', 'atlas sync'),
      ` cannot recover yet. ${journal.stopped.message}`,
    ]
  }

  if (syncStops) {
    // Sync plans every record before it recovers any, so a record that stops
    // it, for any skill copy, stops it before this one.
    return [
      `Skill staging directory belongs to a recorded ${journal.kind}. `,
      mark('command', 'atlas sync'),
      ' stops on another record before it recovers this one.',
    ]
  }

  if (restoreSource) {
    return [
      `This staging folder holds a skill source that an interrupted removal moved. Follow the restore steps on the ${restoreSource === 'lock' ? 'skill lock' : 'recorded removal'} line before running `,
      ...scopedCommandParts('atlas sync', flags),
      '.',
    ]
  }

  return [
    'Skill staging directory belongs to a recorded transaction. Run ',
    ...scopedCommandParts('atlas sync', flags),
    ' to recover it.',
    ...failedSkillNote(),
  ]
}

// flags are the scope flags of the doctor command, which the sync step
// repeats.
export function droppedMessage(options: {
  journal: JournalStaging
  found: UnprovenStaging
  advice: OutputPart[]
  syncStops: boolean
  flags: string | undefined
}): OutputPart[] {
  const { journal, found, advice, syncStops, flags } = options
  const { kind, action } = journal

  const entry =
    found === 'file' || found === 'link' || found === 'entry' ? found : 'folder'

  const copied = action === 'copied'
  const folder = entry === 'folder'

  const identity = folder
    ? "this folder's identity"
    : "its staging folder's identity"

  const reason = copied
    ? 'this machine did not start, as in a copied project or profile.'
    : `stopped before it recorded ${identity}.`

  const empty = found === 'empty'
  const effect = empty ? 'removes this empty folder.' : `leaves this ${entry}.`

  const subject = entry === 'entry' ? 'Another entry' : `A ${entry}`

  const staging = folder
    ? 'Skill staging directory belongs to'
    : `${subject} occupies the staging path of`

  return [
    `${staging} a recorded ${kind} that ${reason} `,
    ...syncEffect({
      effect: `drops this record and ${effect}`,
      syncStops,
      flags,
    }),
    ...(empty ? [] : advice),
  ]
}

export function matchedRecordAdvice(
  { kind, record }: JournalStaging,
  label: (file: string) => string,
): OutputPart[] {
  return [
    `\nThis folder's name ends in the id of skill ${kind} record ${label(record)}. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
  ]
}

// Advice for a non-empty staging folder whose id belongs to a record that
// stops sync or needs recovery. That folder may hold the copy that record
// moved into previous, so doctor withholds any move or delete command even
// when a dropped record matches the folder by path.
export function protectedRecordAdvice(options: {
  id: string
  records: ReadonlyMap<string, JournalStaging>
  unreadable: ReadonlyMap<string, UnreadableRecord>
  label: (file: string) => string
}): OutputPart[] | undefined {
  const { id, records, unreadable, label } = options
  const unread = unreadable.get(id)

  if (unread !== undefined) {
    return [
      `\nThis folder's name ends in the id of skill ${unread.kind} record ${label(unread.record)}. Atlas cannot verify that record. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
    ]
  }

  const matched = records.get(id)

  if (matched !== undefined && matched.action === 'recover')
    return matchedRecordAdvice(matched, label)

  return undefined
}
