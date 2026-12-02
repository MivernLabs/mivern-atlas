import { basename } from 'node:path'
import { type SkillRoute } from './routes.ts'
import {
  type JournalKind,
  type SkillTransaction,
  recordId,
  transactionId,
} from './transactions.ts'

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
// needs it, so each wins over one that sync drops, whose advice can delete
// the folder. The earlier journal wins a tie.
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
