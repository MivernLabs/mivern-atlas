import { join } from 'node:path'
import { type Diagnostic } from '../project/index.ts'
import { type PathValue } from '../files/index.ts'
import {
  type JournalKind,
  transactionRecords,
  readTransaction,
} from './transactions.ts'
import { copiedStaging } from './removal/index.ts'

export function scanSkillJournals(
  root: PathValue,
  label: (file: string) => string,
  diagnostics: Diagnostic[],
): {
  journaled: Set<string>
  pending: Set<string>
  copied: Map<string, JournalKind>
} {
  // A staging folder that a journal names belongs to that journal's
  // recovery. Any other one is left from a crash, and the user deletes it.
  const journaled = new Set<string>()
  // Copies a journal is still changing, which sync finishes first.
  const pending = new Set<string>()
  // Staging folders of journals that a copied project or profile carried,
  // which sync drops, with the kind of each journal.
  const copied = new Map<string, JournalKind>()

  for (const { record, kind } of transactionRecords(root)) {
    let foreign = false

    try {
      const transaction = readTransaction(record)
      const staging = join(root.resolved, transaction.staging)

      foreign = copiedStaging({ transaction, staging })

      if (foreign) copied.set(staging, kind)
      else {
        journaled.add(staging)
        pending.add(join(root.resolved, transaction.route.destination))
      }
    } catch {
      // The journal's own warning covers a record Atlas cannot read.
    }

    diagnostics.push({
      ok: true,
      level: 'warn',
      file: label(record),
      message: foreign
        ? `Recorded skill ${kind} names a staging folder that this machine did not create, as in a copied project or profile. atlas sync drops the record and leaves the skill copy as it is.`
        : 'Recorded skill transaction needs manual review if sync cannot recover it.',
    })
  }

  return { journaled, pending, copied }
}
