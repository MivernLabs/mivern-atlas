import { dirname, join } from 'node:path'
import { type CommandScope, scopedCommand } from '../../output/index.ts'
import {
  portablePath,
  type PathValue,
  type DestinationPlan,
  stat,
} from '../../files/index.ts'
import { type Readers } from '../readers.ts'
import { SourceFolders } from '../source-holders.ts'
import { type State } from '../state/index.ts'
import { droppedStaging } from '../dropped-staging.ts'
import { removalStep } from '../removal/index.ts'
import { unpinnedSourceAt } from '../unpinned-sources.ts'
import { checkStagingRemoval } from '../staging-cleanup.ts'
import { removableStaging } from '../unproven-staging.ts'
import { inspectTransaction } from './inspect.ts'
import { type Recovery } from './recovery.ts'
import { stageRoute } from './checks.ts'
import { checkRecoveryRoute, syncStep } from './route.ts'
import { type OpenedJournal, readJournals } from './journals.ts'

// readers gives the folders the hosts still selected for each skill read,
// so recovery keeps those copies. loading holds the source folders of the
// skills the scope selects or the command loads, so recovery keeps a copy
// that is or holds one. With
// only, recovery plans just the journals of that skill and skips every other
// record, including one it cannot read, so another skill's journal never
// stops the command.
export function planRecovery(
  root: PathValue,
  command: CommandScope,
  destinations: DestinationPlan,
  readers: Readers,
  options: {
    state: Pick<State, 'installs' | 'pins'>
    only?: string
    loading?: SourceFolders
  },
): Recovery[] {
  const { state, only, loading = new SourceFolders() } = options
  const recoveries: Recovery[] = []

  // Sync checks every record before it inspects any, so a record that fails
  // a check stops the command before Atlas inspects any journal.
  for (const journal of readJournals(root, command, state, { only })) {
    const stage = stageRoute(journal.route, journal.staging)

    destinations.addRecordedStaging(stage.requested, stage.destination)

    const recovery = journalRecovery(root, command, journal, {
      readers,
      loading,
    })

    checkBackups(recoveries, recovery)
    recoveries.push(recovery)
  }

  return recoveries
}

// What recovery must still do for a journal that passed the checks before
// recovery. Throws for anything unexpected, as inspection does. The command
// scope gives the scope options that a stop's rerun step repeats.
export function journalRecovery(
  root: PathValue,
  command: CommandScope,
  journal: OpenedJournal,
  options: { readers: Readers; loading: SourceFolders },
): Recovery {
  const { scope } = command
  const { record, transaction, route, staging } = journal
  // Inspection sets a recovery's backup only when recovery restores that
  // folder, so it never gets the journal's backup path.
  const entry = { record, transaction, route, staging }
  const found = inspectTransaction(entry, scope === 'user')

  // A journal saved before Atlas recorded its staging folder, or one that
  // came with a copied project or profile, is only dropped, and the
  // advice covers whatever sits at its staging path.
  const { advice } =
    transaction.identity === undefined || found.copied
      ? droppedStaging({
          transaction,
          staging,
          destination: route.destination,
        })
      : {}

  const inspected = { ...found, advice }

  if (transaction.removal) {
    return removalRecovery(
      root,
      command,
      { ...inspected, loading: options.loading },
      options.readers,
    )
  }

  if (!found.copied && transaction.identity !== undefined && stat(staging)) {
    for (const name of ['staged', 'previous']) {
      const path = join(staging, name)

      if (stat(path)) checkStagingRemoval(staging, command.flags, path)
    }

    checkStagingRemoval(dirname(staging), command.flags, staging)
  } else if (removableStaging(staging)) {
    checkStagingRemoval(dirname(staging), command.flags, staging)
  }

  return inspected
}

// Sync restores at most one backup of a copy, so it stops on a journal that
// holds a backup of a copy that an earlier journal also holds one of.
export function checkBackups(
  prior: readonly Recovery[],
  recovery: Recovery,
): void {
  const { destination } = recovery.route

  if (!recovery.backup) return
  if (
    !prior.some((each) => each.backup && each.route.destination === destination)
  )
    return

  throw new Error(
    `Multiple interrupted backups exist for ${portablePath(destination)}. Restore the intended copy before running Atlas.`,
  )
}

export class BlockedRemovalRestore extends Error {
  constructor(
    message: string,
    readonly previous: string,
    readonly complete: boolean,
  ) {
    super(message)
  }
}

// A kept copy in staging becomes the existing copy for install planning.
// Check that recovery can move it back before sync writes guidance.
function removalRecovery(
  root: PathValue,
  command: CommandScope,
  entry: Recovery,
  readers: Readers,
): Recovery {
  const reading = readers(entry.transaction.name)
  const removal = removalStep(root, command, entry, reading, entry.loading)
  const backup = join(entry.staging, 'previous')

  const dropsJournal =
    removal.action === 'discard' ||
    removal.action === 'disown' ||
    removal.action === 'drop'

  if (dropsJournal) {
    if (removal.action !== 'drop' && removableStaging(entry.staging)) {
      checkStagingRemoval(dirname(entry.staging), command.flags, entry.staging)
    }

    return { ...entry, removal, readers }
  }

  const moved = stat(backup) !== undefined

  if (
    moved &&
    (removal.action === 'keep' || removal.action === 'restore-source')
  ) {
    const { route } = entry

    checkRecoveryRoute(root, command, entry)

    const destination = stat(route.destination)
    const complete = removal.action === 'keep'

    // A partial backup can be used to repair a folder already at the
    // destination. A file must be moved aside before either kind of restore.
    if (destination && (complete || destination.isFile())) {
      const needsPin =
        entry.loading !== undefined &&
        unpinnedSourceAt(route.destination, entry.loading).some(
          (source) => !source.unresolved,
        )

      const step =
        !complete || needsPin
          ? `Move it aside. Then run ${scopedCommand('atlas sync', command.flags)} for the source restore steps.`
          : `Move it aside so recovery can put the staged copy back. ${syncStep(command.flags)}`

      throw new BlockedRemovalRestore(
        `Skill destination "${portablePath(route.requested)}" of an interrupted removal already exists. ${step}`,
        backup,
        complete,
      )
    }
  }

  const planned = { ...entry, removal, readers }

  if (removal.action === 'restore-source') return planned

  if (stat(entry.staging)) {
    const destinationPresent = stat(entry.route.destination) !== undefined

    if (moved) {
      checkStagingRemoval(entry.staging, command.flags, backup)
    } else if (removal.action === 'finish' && destinationPresent) {
      checkStagingRemoval(entry.staging, command.flags)
    }

    checkStagingRemoval(dirname(entry.staging), command.flags, entry.staging)

    const cleanupOnly =
      removal.action === 'finish'
        ? moved || !destinationPresent
        : destinationPresent && !moved && !removal.unmark

    if (cleanupOnly) return { ...planned, stagingCleanupOnly: true }
  }

  if (removal.action === 'keep' && moved) return { ...planned, backup }

  return planned
}
