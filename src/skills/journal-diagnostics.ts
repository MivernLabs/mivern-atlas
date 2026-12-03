import { join, basename } from 'node:path'
import { type PathValue, DestinationPlan } from '../files/index.ts'
import { type CommandScope, type Diagnostic } from '../output/index.ts'
import { errorMessage } from '../errors/index.ts'
import { stagedRemovalAdvice } from './removal/index.ts'
import { syncEffect } from './sync-advice.ts'
import {
  removalJournalMessage,
  unfinishedCleanup,
} from './removal-journal-message.ts'
import { type State } from './state/index.ts'
import { type Readers } from './readers.ts'
import { type SourceFolders } from './source-holders.ts'
import { type SkillRoute, decodeRoute, checkSkillRoute } from './routes.ts'
import {
  type JournalKind,
  type SkillTransaction,
  transactionId,
  transactionRecords,
  readTransaction,
  transactionPaths,
} from './transactions/index.ts'
import {
  type OpenedJournal,
  type Recovery,
  BrokenRoute,
  BlockedRemovalRestore,
  openJournal,
  checkBeforeRecovery,
  stageRoute,
  journalRecovery,
  checkBackups,
} from './recovery/index.ts'
import {
  type JournalStaging,
  type JournalStop,
  type UnreadableRecord,
  decidingJournal,
  readableRecordsById,
} from './journal-records.ts'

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
  command: CommandScope
  label: (file: string) => string
  state: Pick<State, 'installs' | 'pins'>
  // The folders and source folders that recovery of a removal keeps, as
  // sync passes them to planRecovery.
  readers: Readers
  loading: SourceFolders
}): {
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
  diagnostics: Diagnostic[]
} {
  const { root, command, label, state, readers, loading } = options
  const { scope } = command

  const scanned = transactionRecords(root, scope).flatMap(
    (entry) => scan(entry) ?? [],
  )

  // Sync plans the staging folder of every journal that passes the checks
  // before recovery, in record order, and stops on one that overlaps an
  // earlier one. It then inspects the journal, also one that it then drops,
  // and stops on the first inspection that fails. It also stops on the
  // second journal that holds a backup of the same copy. Doctor reports every
  // such stop.
  const destinations = new DestinationPlan(root)
  const prior: Recovery[] = []
  const restoringCopies = new Set<string>()
  const blockedRestores = new Map<string, BlockedRemovalRestore>()

  for (const each of scanned) {
    const { found, opened } = each

    if (found === undefined || opened === undefined) continue
    if (found.action === 'recover' && found.stopped !== undefined) continue

    try {
      const stage = stageRoute(opened.route, opened.staging)

      // Sync plans a recorded staging folder with the JavaScript checks only,
      // because recovery checks its identity and links itself.
      destinations.addRecordedStaging(stage.requested, stage.destination)

      const recovery = journalRecovery(root, command, opened, {
        readers,
        loading,
      })

      checkBackups(prior, recovery)
      prior.push(recovery)

      if (recovery.backup !== undefined && recovery.removal?.action === 'keep')
        restoringCopies.add(recovery.route.destination)
    } catch (error) {
      if (error instanceof BlockedRemovalRestore) {
        blockedRestores.set(opened.route.destination, error)
      }

      // A removal that puts back its copy checks the copy's route here.
      each.found = {
        ...found,
        action: 'recover',
        stopped: stopFor(error, opened.route),
      }
    }
  }

  const journals = new Map<string, JournalStaging>()
  const unreadable = new Map<string, UnreadableRecord>()
  const pending = new Set<string>()
  const stoppedRoutes: SkillRoute[] = []
  const stoppedCopies = new Set<string>()

  const name = (staging: string, journal: JournalStaging) => {
    const known = journals.get(staging)

    journals.set(staging, known ? decidingJournal(known, journal) : journal)
  }

  for (const each of scanned) {
    const { record, kind, found } = each
    const id = basename(record, '.json')

    if (found === undefined) {
      const key = id.toLowerCase()

      if (transactionId.test(key)) unreadable.set(key, { record, kind })

      continue
    }

    name(join(root.resolved, found.transaction.staging), found)

    // A journal whose staging field no longer names the folder Atlas
    // derives for it stops sync, which leaves that folder in place.
    const derived =
      stopOf(each) === undefined
        ? undefined
        : derivedStaging(id, kind, found.transaction)

    if (derived !== undefined) name(derived, found)

    if (found.action === 'recover') pending.add(found.destination)

    const stop = stopOf(each)

    if (stop !== undefined) stoppedCopies.add(found.destination)
    if (stop?.route !== undefined) stoppedRoutes.push(stop.route)
  }

  const records = readableRecordsById(
    scanned.flatMap(({ found }) => (found ? [found] : [])),
  )

  // A journal whose checks stop sync fails doctor, as sync fails. Doctor
  // gives the route that such a check covers no line of its own, so this
  // line alone reports the failure.
  const syncStops = scanned.some((each) => stopOf(each) !== undefined)

  const planned = new Map(prior.map((entry) => [entry.record, entry]))

  const diagnostics = scanned.map((each): Diagnostic => {
    const { record, kind, found } = each
    const stopped = stopOf(each)

    const dropped =
      found?.action === 'copied'
        ? 'names a staging folder that this machine did not create, as in a copied project or profile.'
        : found?.action === 'unstarted'
          ? "stopped before it recorded its staging folder's identity."
          : undefined

    const recovery = planned.get(record)

    if (
      recovery?.removal?.action === 'restore-source' &&
      recovery.removal.sources.length === 0
    ) {
      return {
        ok: true,
        level: 'warn',
        file: label(record),
        message: stagedRemovalAdvice(
          recovery,
          recovery.removal,
          command.flags,
          syncStops,
        ),
      }
    }

    let message: Diagnostic['message'] =
      'Recorded skill transaction needs manual review if sync cannot recover it.'

    if (stopped !== undefined) {
      message = `Recorded skill ${kind} stops atlas sync. ${stopped.message}`
    } else if (dropped !== undefined) {
      message = [
        `Recorded skill ${kind} ${dropped} `,
        ...syncEffect({
          effect: 'drops this record and leaves the skill copy as it is.',
          syncStops,
          flags: command.flags,
        }),
      ]
    } else if (
      recovery?.removal !== undefined &&
      recovery.removal.action !== 'restore-source'
    ) {
      message = removalJournalMessage(recovery, command.flags, syncStops)
    } else if (found?.transaction.cleaning) {
      message = unfinishedCleanup('install', command.flags, syncStops)
    }

    return {
      ok: stopped === undefined,
      level: stopped === undefined ? 'warn' : 'fail',
      file: label(record),
      message,
    }
  })

  return {
    journals,
    records,
    unreadable,
    pending,
    restoringCopies,
    recoveries: prior,
    stoppedRoutes,
    stoppedCopies,
    blockedRestores,
    syncStops,
    diagnostics,
  }

  function scan(entry: {
    record: string
    kind: JournalKind
  }): Scanned | undefined {
    const { record, kind } = entry
    let transaction: SkillTransaction | undefined

    try {
      transaction = readTransaction(record, label(record))

      if (transaction === undefined) return
    } catch {
      // openJournal reports the failure with sync's message.
    }

    const checked = beforeRecovery(entry, transaction)

    if (checked === undefined) return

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
  ):
    | { copied: boolean; stopped?: JournalStop; opened?: OpenedJournal }
    | undefined {
    let opened: OpenedJournal | undefined

    try {
      opened = openJournal(root, scope, entry, transaction)

      if (opened === undefined) return

      return { ...checkBeforeRecovery(root, command, opened, state), opened }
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
