import { join } from 'node:path'
import { type Diagnostic } from '../project/index.ts'
import { type PathValue } from '../files/index.ts'
import { errorMessage } from '../errors/index.ts'
import { type SkillScope } from './state/index.ts'
import { decodeRoute } from './routes.ts'
import {
  type JournalKind,
  transactionRecords,
  readTransaction,
} from './transactions.ts'
import { copiedStaging } from './removal/index.ts'
import { checkRecoveryRoute } from './recovery/index.ts'

// What sync does with the staging folder that a journal names. recover
// finishes or undoes the journal, and stopped holds the message that stops
// sync before it does. copied and unstarted drop the journal: one came with
// a copied project or profile, and the other stopped before it recorded its
// staging folder.
export type JournalStaging = { kind: JournalKind } & (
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
  // Copies a journal is still changing, which sync finishes first.
  pending: Set<string>
} {
  const journals = new Map<string, JournalStaging>()
  const pending = new Set<string>()

  for (const { record, kind } of transactionRecords(root)) {
    let found: JournalStaging | undefined

    try {
      const transaction = readTransaction(record)
      const staging = join(root.resolved, transaction.staging)

      found = copiedStaging({ transaction, staging })
        ? { kind, action: 'copied' }
        : transaction.identity === undefined && !transaction.adoption
          ? { kind, action: 'unstarted' }
          : { kind, action: 'recover', stopped: stopped(transaction) }

      journals.set(staging, found)

      if (found.action === 'recover')
        pending.add(join(root.resolved, transaction.route.destination))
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

  // Sync checks the route of an install journal it recovers before it
  // reads the staging folder, and stops when the check fails, as when the
  // route leads through a link. A removal checks its route only before it
  // moves a copy.
  function stopped(
    transaction: ReturnType<typeof readTransaction>,
  ): string | undefined {
    if (transaction.removal) return undefined

    try {
      const route = decodeRoute(
        root,
        scope,
        transaction.name,
        transaction.route,
      )

      checkRecoveryRoute(root, scope, route)
    } catch (error) {
      return errorMessage(error)
    }

    return undefined
  }

  return { journals, pending }
}
