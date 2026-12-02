import { join } from 'node:path'
import {
  portablePath,
  type PathValue,
  type DestinationPlan,
  stat,
} from '../../files/index.ts'
import { type CommandScope } from '../command-scope.ts'
import { type Readers } from '../readers.ts'
import { droppedStaging } from '../dropped-staging.ts'
import { removalStep } from '../removal/index.ts'
import { inspectTransaction } from './inspect.ts'
import { type Recovery } from './recovery.ts'
import { stageRoute } from './checks.ts'
import { checkRecoveryRoute } from './route.ts'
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
  options: { only?: string; loading?: ReadonlySet<string> } = {},
): Recovery[] {
  const { only, loading = new Set<string>() } = options
  const recoveries: Recovery[] = []

  // Sync checks every record before it inspects any, so a record that fails
  // a check stops the command before Atlas inspects any journal.
  for (const journal of readJournals(root, command, { only })) {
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
  options: { readers: Readers; loading: ReadonlySet<string> },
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
      ? droppedStaging(root, scope, {
          transaction,
          staging,
          destination: route.destination,
        })
      : {}

  const inspected = { ...found, advice }

  return transaction.removal
    ? removalRecovery(
        root,
        command,
        { ...inspected, loading: options.loading },
        options.readers,
      )
    : inspected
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

// A removal that recovery ends by keeping a copy moved into staging puts it
// back, so an install plans for that copy. Recovery puts it back only
// through the route the removal recorded, so a link that changed that route
// stops planning with the message that names the link, as it stops an
// install journal. Otherwise sync would write guidance and then fail on
// every rerun.
function removalRecovery(
  root: PathValue,
  command: CommandScope,
  entry: Recovery,
  readers: Readers,
): Recovery {
  const { scope } = command
  const reading = readers(entry.transaction.name)
  const removal = removalStep(root, scope, entry, reading, entry.loading)
  const backup = join(entry.staging, 'previous')

  if (removal.action !== 'keep' || !stat(backup))
    return { ...entry, removal, readers }

  checkRecoveryRoute(root, command, entry)

  return { ...entry, removal, readers, backup }
}
