import { join, basename } from 'node:path'
import { type Diagnostic } from '../project/index.ts'
import { type PathValue, DestinationPlan } from '../files/index.ts'
import { errorMessage } from '../errors/index.ts'
import { syncEffect } from './sync-advice.ts'
import { type SkillScope } from './state/index.ts'
import { type Readers } from './readers.ts'
import { type SkillRoute, decodeRoute, checkSkillRoute } from './routes.ts'
import {
  type JournalKind,
  type SkillTransaction,
  transactionId,
  transactionRecords,
  readTransaction,
  transactionPaths,
} from './transactions.ts'
import {
  type OpenedJournal,
  type Recovery,
  BrokenRoute,
  openJournal,
  checkBeforeRecovery,
  stageRoute,
  journalRecovery,
  checkBackups,
} from './recovery/index.ts'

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

// A journal record with what its checks found. found is undefined for a
// record that Atlas cannot read, and unreadable then holds sync's message.
type Scanned = {
  record: string
  kind: JournalKind
  found?: JournalStaging
  unreadable?: JournalStop
  opened?: OpenedJournal
}

// The message that stops sync on a scanned record, if any.
function stopOf({ found, unreadable }: Scanned): JournalStop | undefined {
  if (found === undefined) return unreadable

  return found.action === 'recover' ? found.stopped : undefined
}

export function scanSkillJournals(options: {
  root: PathValue
  scope: SkillScope
  label: (file: string) => string
  // The folders and source folders that recovery of a removal keeps, as
  // sync passes them to planRecovery.
  readers: Readers
  loading: ReadonlySet<string>
}): {
  // Each staging folder a journal names, by the path it recorded, and for a
  // journal whose checks stop sync, also by the path Atlas derives for it.
  journals: Map<string, JournalStaging>
  // Each readable record, by the id in its file name.
  records: Map<string, JournalStaging>
  // The records that Atlas cannot read, by the id in their file names.
  unreadable: Map<string, UnreadableRecord>
  // Copies whose local journals defer marker inspection.
  pending: Set<string>
  // The routes whose failed check stops sync on a journal. The journal's
  // line already reports that failure.
  stoppedRoutes: SkillRoute[]
  // The copy paths of journals that stop sync. Sync stops before it
  // recovers, installs or retires a copy there, so doctor tells the user to
  // run sync for none of them, and the journal's line reports the stop.
  stoppedCopies: Set<string>
  // Whether any record stops sync. Sync plans every record before it
  // recovers any, so it then recovers none.
  syncStops: boolean
  diagnostics: Diagnostic[]
} {
  const { root, scope, label, readers, loading } = options
  const scanned = transactionRecords(root).map((entry) => scan(entry))

  // Sync plans the staging folder of every journal that passes the checks
  // before recovery, in record order, and stops on one that overlaps an
  // earlier one. It then inspects the journal, also one that it then drops,
  // and stops on the first inspection that fails. It also stops on the
  // second journal that holds a backup of the same copy. Doctor reports every
  // such stop.
  const destinations = new DestinationPlan(root)
  const prior: Recovery[] = []

  for (const each of scanned) {
    const { found, opened } = each

    if (found === undefined || opened === undefined) continue
    if (found.action === 'recover' && found.stopped !== undefined) continue

    try {
      const stage = stageRoute(opened.route, opened.staging)

      // Sync plans a recorded staging folder with the JavaScript checks only,
      // because recovery checks its identity and links itself.
      destinations.addRecordedStaging(stage.requested, stage.destination)

      const recovery = journalRecovery(root, scope, opened, {
        readers,
        loading,
      })

      checkBackups(prior, recovery)
      prior.push(recovery)
    } catch (error) {
      // A removal that puts back its copy checks the copy's route here.
      each.found = {
        ...found,
        action: 'recover',
        stopped: stopFor(error, opened.route),
      }
    }
  }

  const journals = new Map<string, JournalStaging>()
  const records = new Map<string, JournalStaging>()
  const unreadable = new Map<string, UnreadableRecord>()
  const pending = new Set<string>()
  const stoppedRoutes: SkillRoute[] = []
  const stoppedCopies = new Set<string>()

  const name = (staging: string, journal: JournalStaging) => {
    const known = journals.get(staging)

    journals.set(staging, known ? decidingJournal(known, journal) : journal)
  }

  const nameRecord = (id: string, journal: JournalStaging) => {
    if (!transactionId.test(id)) return

    const known = records.get(id)

    records.set(id, known ? decidingJournal(known, journal) : journal)
  }

  for (const each of scanned) {
    const { record, kind, found } = each
    const id = basename(record, '.json')

    if (found === undefined) {
      if (transactionId.test(id)) unreadable.set(id, { record, kind })

      continue
    }

    name(join(root.resolved, found.transaction.staging), found)
    nameRecord(id.toLowerCase(), found)

    // A journal whose staging field no longer names the folder Atlas
    // derives for it stops sync, which leaves that folder in place.
    const derived =
      stopOf(each) === undefined
        ? undefined
        : derivedStaging(id, kind, found.transaction)

    if (derived !== undefined) name(derived, found)

    if (found.action !== 'copied') pending.add(found.destination)

    const stop = stopOf(each)

    if (stop !== undefined) stoppedCopies.add(found.destination)
    if (stop?.route !== undefined) stoppedRoutes.push(stop.route)
  }

  // A journal whose checks stop sync fails doctor, as sync fails. Doctor
  // gives the route that such a check covers no line of its own, so this
  // line alone reports the failure.
  const syncStops = scanned.some((each) => stopOf(each) !== undefined)

  const diagnostics = scanned.map((each): Diagnostic => {
    const { record, kind, found } = each
    const stopped = stopOf(each)

    const dropped =
      found?.action === 'copied'
        ? 'names a staging folder that this machine did not create, as in a copied project or profile.'
        : found?.action === 'unstarted'
          ? "stopped before it recorded its staging folder's identity."
          : undefined

    return {
      ok: stopped === undefined,
      level: stopped === undefined ? 'warn' : 'fail',
      file: label(record),
      message:
        stopped !== undefined
          ? `Recorded skill ${kind} stops atlas sync. ${stopped.message}`
          : dropped === undefined
            ? 'Recorded skill transaction needs manual review if sync cannot recover it.'
            : [
                `Recorded skill ${kind} ${dropped} `,
                ...syncEffect(
                  'drops this record and leaves the skill copy as it is.',
                  syncStops,
                ),
              ],
    }
  })

  return {
    journals,
    records,
    unreadable,
    pending,
    stoppedRoutes,
    stoppedCopies,
    syncStops,
    diagnostics,
  }

  function scan(entry: { record: string; kind: JournalKind }): Scanned {
    const { record, kind } = entry
    let transaction: SkillTransaction | undefined

    try {
      transaction = readTransaction(record)
    } catch {
      // openJournal reports the failure with sync's message.
    }

    const checked = beforeRecovery(entry, transaction)

    if (transaction === undefined)
      return { ...entry, unreadable: checked.stopped }

    const staging = {
      record,
      kind,
      transaction,
      destination: join(root.resolved, transaction.route.destination),
    }

    // Sync drops a journal only after these checks pass, so a failed
    // check stops it for any journal.
    const found: JournalStaging =
      checked.stopped !== undefined
        ? { ...staging, action: 'recover', stopped: checked.stopped }
        : checked.copied
          ? { ...staging, action: 'copied' }
          : transaction.identity === undefined && !transaction.adoption
            ? { ...staging, action: 'unstarted' }
            : { ...staging, action: 'recover' }

    return { ...entry, opened: checked.opened, found }
  }

  // Sync makes these checks on every journal before it plans recovery, and
  // stops when one fails, as when an install's route leads through a link.
  function beforeRecovery(
    entry: { record: string; kind: JournalKind },
    transaction: SkillTransaction | undefined,
  ): { copied: boolean; stopped?: JournalStop; opened?: OpenedJournal } {
    let opened: OpenedJournal | undefined

    try {
      opened = openJournal(root, scope, entry, transaction)

      return { ...checkBeforeRecovery(root, scope, opened), opened }
    } catch (error) {
      return { copied: false, stopped: stopFor(error, opened?.route), opened }
    }
  }

  // The stop for a failed check of a journal. A failure of the journal's
  // route check carries that route, so the journal's line alone reports it.
  function stopFor(error: unknown, route: SkillRoute | undefined): JournalStop {
    const message = errorMessage(error)

    const fromRoute =
      route !== undefined &&
      (error instanceof BrokenRoute || message === routeFailure(route))

    return fromRoute ? { message, route } : { message }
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

  // The staging path Atlas derives for a journal from its record id and
  // route, or undefined when Atlas cannot derive it.
  function derivedStaging(
    id: string,
    kind: JournalKind,
    transaction: SkillTransaction,
  ): string | undefined {
    try {
      const route = decodeRoute(
        root,
        scope,
        transaction.name,
        transaction.route,
      )

      return transactionPaths(root, scope, route, id, kind).staging
    } catch {
      return undefined
    }
  }
}
