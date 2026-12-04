import { type Diagnostic, outputParts } from '../output/index.ts'
import { stagedRemovalAdvice } from './removal/index.ts'
import {
  type AdviceLine,
  adviceLine,
  afterStop,
  failedSkillNote,
  syncEffect,
} from './sync-advice.ts'
import {
  removalJournalMessage,
  unfinishedCleanup,
} from './removal-journal-message.ts'
import { type JournalKind } from './transactions/index.ts'
import {
  type OpenedJournal,
  type Recovery,
  recoveryMessage,
} from './recovery/index.ts'
import { type JournalStaging, type JournalStop } from './journal-records.ts'

// A journal record with what its checks found. found is undefined for a
// record that Atlas cannot read, and unreadable then holds sync's message.
export type Scanned = {
  record: string
  kind: JournalKind
  found?: JournalStaging
  unreadable?: JournalStop
  opened?: OpenedJournal
}

// The message that stops sync on a scanned record, if any.
export function stopOf({
  found,
  unreadable,
}: Scanned): JournalStop | undefined {
  if (found === undefined) return unreadable

  return found.action === 'recover' ? found.stopped : undefined
}

// The doctor line for a journal record. recovery is the record's recovery
// plan when its checks pass. A record that stops sync fails, and any other
// record's line says what sync does once it passes every stop.
export function journalLine(
  each: Scanned,
  options: {
    label: (file: string) => string
    recovery: Recovery | undefined
    flags: string | undefined
  },
): Diagnostic | AdviceLine {
  const { label, recovery, flags } = options
  const { record, kind, found } = each
  const stopped = stopOf(each)
  const file = label(record)

  if (stopped !== undefined) {
    return {
      ok: false,
      level: 'fail',
      file,
      message: `Recorded skill ${kind} stops atlas sync. ${stopped.message}`,
    }
  }

  const dropped =
    found?.action === 'copied'
      ? 'names a staging folder that this machine did not create, as in a copied project or profile.'
      : found?.action === 'unstarted'
        ? "stopped before it recorded its staging folder's identity."
        : undefined

  const line = { ok: true, level: 'warn' as const, file }

  if (
    recovery?.removal?.action === 'restore-source' &&
    recovery.removal.sources.length === 0
  ) {
    const { removal } = recovery

    return adviceLine(line, ({ beforePlanning }) =>
      stagedRemovalAdvice(recovery, removal, flags, afterStop(beforePlanning)),
    )
  }

  if (dropped !== undefined) {
    return adviceLine(line, ({ last }) => [
      `Recorded skill ${kind} ${dropped} `,
      ...syncEffect({
        effect: 'drops this record and leaves the skill copy as it is.',
        earlier: last,
        flags,
      }),
    ])
  }

  if (
    recovery?.removal !== undefined &&
    recovery.removal.action !== 'restore-source'
  ) {
    return adviceLine(line, ({ last }) =>
      removalJournalMessage(recovery, flags, last),
    )
  }

  if (found?.transaction.cleaning) {
    return adviceLine(line, ({ last }) =>
      unfinishedCleanup('install', flags, last),
    )
  }

  if (recovery === undefined)
    throw new Error('Expected a recovery plan for this skill journal.')

  return adviceLine(line, ({ last }) =>
    last === undefined
      ? [
          ...outputParts(recoveryMessage(recovery, true, flags)),
          ...failedSkillNote('\n'),
        ]
      : syncEffect({ effect: `recovers this ${kind}.`, earlier: last, flags }),
  )
}
