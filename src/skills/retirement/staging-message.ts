import { type OutputPart, mark } from '../../output/index.ts'
import {
  type JournalStaging,
  type UnreadableRecord,
} from '../journal-records.ts'
import { failedSkillNote, syncEffect } from '../sync-advice.ts'

// The doctor warning message for a scanned staging folder.
export function stagingMessage(options: {
  unread: UnreadableRecord | undefined
  journal: JournalStaging | undefined
  empty: boolean
  advice: OutputPart[]
  syncStops: boolean
  label: (file: string) => string
}): OutputPart[] {
  const { unread, journal, empty, advice, syncStops, label } = options

  if (unread !== undefined) {
    return [
      `This staging folder belongs to skill ${unread.kind} record ${label(unread.record)}. Atlas cannot read that record. The folder may hold the skill copy. Atlas prints no command to delete the folder.`,
    ]
  }

  if (journal === undefined) {
    return [
      'Skill staging directory is left from an interrupted run. Confirm no Atlas process is running.',
      ...advice,
    ]
  }

  if (journal.action !== 'recover')
    return droppedMessage(journal, empty, advice, syncStops)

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

  return [
    'Skill staging directory belongs to a recorded transaction. Run ',
    mark('command', 'atlas sync'),
    ' to recover it.',
    ...failedSkillNote(),
  ]
}

export function droppedMessage(
  { kind, action }: JournalStaging,
  empty: boolean,
  advice: OutputPart[],
  syncStops: boolean,
): OutputPart[] {
  const reason =
    action === 'copied'
      ? 'this machine did not start, as in a copied project or profile.'
      : "stopped before it recorded this folder's identity."

  const effect = empty ? 'removes this empty folder.' : 'leaves this folder.'

  return [
    `Skill staging directory belongs to a recorded ${kind} that ${reason} `,
    ...syncEffect(`drops this record and ${effect}`, syncStops),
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
