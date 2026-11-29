import { join } from 'node:path'
import { type Diagnostic } from '../project/index.ts'
import { type PathValue } from '../files/index.ts'
import { errorMessage } from '../errors/index.ts'
import { type SkillScope } from './state/index.ts'
import { decodeRoute } from './routes.ts'
import {
  type JournalKind,
  type SkillTransaction,
  transactionRecords,
  readTransaction,
} from './transactions.ts'
import { checkBeforeRecovery } from './recovery/index.ts'

// What sync does with the staging folder that a journal names. recover
// finishes or undoes the journal, and stopped holds the message that stops
// sync before it does. copied and unstarted drop the journal: one came with
// a copied project or profile, and the other stopped before it recorded its
// staging folder. destination is the copy's recorded path.
export type JournalStaging = {
  kind: JournalKind
  transaction: SkillTransaction
  destination: string
} & (
  | { action: 'recover'; stopped?: string }
  | { action: 'copied' }
  | { action: 'unstarted' }
)

export function scanSkillJournals(
  root: PathValue,
  scope: SkillScope,
  label: (file: string) => string,
  diagnostics: Diagnostic[],
): {
  // Each staging folder a journal names, by the path it recorded.
  journals: Map<string, JournalStaging>
  // Copies whose local journals defer marker inspection.
  pending: Set<string>
} {
  const journals = new Map<string, JournalStaging>()
  const pending = new Set<string>()

  for (const { record, kind } of transactionRecords(root)) {
    let found: JournalStaging | undefined

    try {
      const transaction = readTransaction(record)
      const staging = join(root.resolved, transaction.staging)
      const destination = join(root.resolved, transaction.route.destination)
      const journal = { kind, transaction, destination }

      const checked = beforeRecovery(transaction, staging)

      found = checked.copied
        ? { ...journal, action: 'copied' }
        : transaction.identity === undefined && !transaction.adoption
          ? { ...journal, action: 'unstarted' }
          : { ...journal, action: 'recover', stopped: checked.stopped }

      journals.set(staging, found)

      if (found.action !== 'copied') pending.add(destination)
    } catch {
      // The journal's own warning covers a record Atlas cannot read.
    }

    diagnostics.push({
      ok: true,
      level: 'warn',
      file: label(record),
      message:
        found?.action === 'copied'
          ? `Recorded skill ${kind} names a staging folder that this machine did not create, as in a copied project or profile. atlas sync drops the record and leaves the skill copy as it is.`
          : found?.action === 'unstarted'
            ? `Recorded skill ${kind} stopped before it recorded its staging folder's identity. atlas sync drops the record and leaves the skill copy as it is.`
            : found?.stopped !== undefined
              ? `Recorded skill ${kind} stops atlas sync. ${found.stopped}`
              : 'Recorded skill transaction needs manual review if sync cannot recover it.',
    })
  }

  // Sync makes these checks on every journal before it plans recovery, and
  // stops when one fails, as when an install's route leads through a link.
  function beforeRecovery(
    transaction: SkillTransaction,
    staging: string,
  ): { copied: boolean; stopped?: string } {
    try {
      const route = decodeRoute(
        root,
        scope,
        transaction.name,
        transaction.route,
      )

      return checkBeforeRecovery(root, scope, { route, transaction, staging })
    } catch (error) {
      return { copied: false, stopped: errorMessage(error) }
    }
  }

  return { journals, pending }
}
