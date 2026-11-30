import { join } from 'node:path'
import { type Diagnostic } from '../project/index.ts'
import { type PathValue } from '../files/index.ts'
import { errorMessage } from '../errors/index.ts'
import { type SkillScope } from './state/index.ts'
import { type SkillRoute, decodeRoute, checkSkillRoute } from './routes.ts'
import {
  type JournalKind,
  type SkillTransaction,
  transactionRecords,
  readTransaction,
} from './transactions.ts'
import { BrokenRoute, checkBeforeRecovery } from './recovery/index.ts'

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
  | { action: 'recover'; stopped?: JournalStop }
  | { action: 'copied' }
  | { action: 'unstarted' }
)

// The message that stops sync on a journal. route is the journal's route
// when the failure of that route's check stops sync, so the journal's line
// already reports that failure.
export type JournalStop = { message: string; route?: SkillRoute }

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

      // Sync drops a journal only after these checks pass, so a failed
      // check stops it for any journal.
      found =
        checked.stopped !== undefined
          ? { ...journal, action: 'recover', stopped: checked.stopped }
          : checked.copied
            ? { ...journal, action: 'copied' }
            : transaction.identity === undefined && !transaction.adoption
              ? { ...journal, action: 'unstarted' }
              : { ...journal, action: 'recover' }

      journals.set(staging, found)

      if (found.action !== 'copied') pending.add(destination)
    } catch {
      // The journal's own warning covers a record Atlas cannot read.
    }

    // A journal whose checks stop sync fails doctor, as sync fails. Doctor
    // gives the route that such a check covers no line of its own, so this
    // line alone reports the failure.
    const stops = found?.action === 'recover' && found.stopped !== undefined

    diagnostics.push({
      ok: !stops,
      level: stops ? 'fail' : 'warn',
      file: label(record),
      message:
        found?.action === 'copied'
          ? `Recorded skill ${kind} names a staging folder that this machine did not create, as in a copied project or profile. atlas sync drops the record and leaves the skill copy as it is.`
          : found?.action === 'unstarted'
            ? `Recorded skill ${kind} stopped before it recorded its staging folder's identity. atlas sync drops the record and leaves the skill copy as it is.`
            : found?.stopped !== undefined
              ? `Recorded skill ${kind} stops atlas sync. ${found.stopped.message}`
              : 'Recorded skill transaction needs manual review if sync cannot recover it.',
    })
  }

  // Sync makes these checks on every journal before it plans recovery, and
  // stops when one fails, as when an install's route leads through a link.
  function beforeRecovery(
    transaction: SkillTransaction,
    staging: string,
  ): { copied: boolean; stopped?: JournalStop } {
    let route: SkillRoute | undefined

    try {
      route = decodeRoute(root, scope, transaction.name, transaction.route)

      return checkBeforeRecovery(root, scope, { route, transaction, staging })
    } catch (error) {
      const message = errorMessage(error)

      const fromRoute =
        route !== undefined &&
        (error instanceof BrokenRoute || message === routeFailure(route))

      return {
        copied: false,
        stopped: fromRoute ? { message, route } : { message },
      }
    }
  }

  // The message of a failed route check. A route check that fails without a
  // link to name stops the journal with this message.
  function routeFailure(route: SkillRoute): string | undefined {
    try {
      checkSkillRoute(root, scope, route)

      return undefined
    } catch (error) {
      return errorMessage(error)
    }
  }

  return { journals, pending }
}
