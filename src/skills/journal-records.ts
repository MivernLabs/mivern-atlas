import { basename } from 'node:path'
import { type Diagnostic } from '../output/index.ts'
import { type BlockedRemovalRestore, type Recovery } from './recovery/index.ts'
import { type JournalStopLine } from './journal-stops.ts'
import { type SkillRoute } from './routes.ts'
import {
  type JournalKind,
  type SkillTransaction,
  recordId,
  transactionId,
} from './transactions/index.ts'

// What sync does with the staging folder that a journal names. recover
// finishes or undoes the journal, and stopped holds the message that stops
// sync before it does. copied and unstarted drop the journal: one came with
// a copied project or profile, and the other stopped before it recorded its
// staging folder. destination is the copy's recorded path.
export type JournalStaging = {
  record: string
  kind: JournalKind
  transaction: SkillTransaction
  destination: string
} & (
  | { action: 'recover'; stopped?: JournalStop }
  | { action: 'copied' }
  | { action: 'unstarted' }
)

// The message that stops sync on a journal. route is the journal's route
// when the failure of that route's check stops sync, so the journal's line
// already reports that failure.
export type JournalStop = { message: string; route?: SkillRoute }

// A journal record that Atlas cannot read, which stops sync.
export type UnreadableRecord = { record: string; kind: JournalKind }

// Which of two journals that name one staging folder decides its advice. A
// journal that stops sync keeps the folder, and one that sync recovers
// needs it, so each wins over one that sync drops. The earlier journal
// wins a tie.
export function decidingJournal(
  earlier: JournalStaging,
  later: JournalStaging,
): JournalStaging {
  return weight(later) < weight(earlier) ? later : earlier
}

function weight(journal: JournalStaging): number {
  if (journal.action !== 'recover') return 2

  return journal.stopped === undefined ? 1 : 0
}

// Readable journal records by the id in their file name or recorded staging
// path. When two records share an id, the one that stops sync decides, then
// one that sync recovers, then one that sync drops.
export function readableRecordsById(
  journals: Iterable<JournalStaging>,
): Map<string, JournalStaging> {
  const byId = new Map<string, JournalStaging>()

  const add = (id: string, journal: JournalStaging) => {
    if (!transactionId.test(id)) return

    const known = byId.get(id)

    byId.set(id, known ? decidingJournal(known, journal) : journal)
  }

  for (const journal of journals) {
    add(basename(journal.record, '.json').toLowerCase(), journal)
    add(recordId(journal.transaction.staging), journal)
  }

  return byId
}

// What doctor's journal scan finds.
export type JournalScan = {
  // Each staging folder a journal names, by the path it recorded, and for a
  // journal whose checks stop sync, also by the path Atlas derives for it.
  journals: Map<string, JournalStaging>
  // Each readable record, by the id in its file name or recorded staging path.
  records: Map<string, JournalStaging>
  // The records that Atlas cannot read, by the lowercase id in their file names.
  unreadable: Map<string, UnreadableRecord>
  // Copies whose local journals defer marker inspection.
  pending: Set<string>
  // Copies that a removal journal puts back from staging.
  restoringCopies: Set<string>
  // Recovery plans that passed the journal checks.
  recoveries: readonly Recovery[]
  // The routes whose failed check stops sync on a journal. The journal's
  // line already reports that failure.
  stoppedRoutes: SkillRoute[]
  // The copy paths of journals that stop sync. Sync stops before it
  // recovers, installs or retires a copy there, so doctor tells the user to
  // run sync for none of them, and the journal's line reports the stop.
  stoppedCopies: Set<string>
  blockedRestores: ReadonlyMap<string, BlockedRemovalRestore>
  // Whether any record stops sync. Sync plans every record before it
  // recovers any, so it then recovers none.
  syncStops: boolean
  // Whether a record's own checks stop sync. Sync makes these checks when it
  // reads the protected skill paths, before the recorded routes and before
  // it plans guidance. Recovery planning, such as a staging folder that
  // recovery cannot clean, comes after the recorded routes.
  recordStops: boolean
  // The first record whose own checks stop sync.
  recordStop: string | undefined
  // Each record that stops sync, in the order sync reaches it: a record
  // sync cannot read, which it checks before it takes the locks, then a
  // record whose own checks fail, then a record whose recovery planning
  // fails. message is the line's message, and cause is the stop alone.
  stops: JournalStopLine[]
  diagnostics: Diagnostic[]
}
