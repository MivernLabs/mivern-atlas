import { join } from 'node:path'
import {
  type PathValue,
  type DestinationPlan,
  stat,
} from '../../files/index.ts'
import { transactionRecords, readTransaction } from '../transactions.ts'
import { type SkillScope } from '../state/index.ts'
import { type Readers } from '../readers.ts'
import { droppedStaging } from '../dropped-staging.ts'
import { removalStep } from '../removal/index.ts'
import { inspectTransaction } from './inspect.ts'
import { type Recovery } from './recovery.ts'
import { stageRoute, checkBeforeRecovery } from './checks.ts'
import { type OpenedJournal, openJournal, checkBackups } from './journal.ts'

// readers gives the folders the hosts still selected for each skill read,
// so recovery keeps those copies. loading holds the source folders of the
// skills the scope selects or the command loads, so recovery keeps a copy
// that is or holds one. With
// only, recovery plans just the journals of that skill and skips every other
// record, including one it cannot read, so another skill's journal never
// stops the command.
export function planRecovery(
  root: PathValue,
  scope: SkillScope,
  destinations: DestinationPlan,
  readers: Readers,
  options: { only?: string; loading?: ReadonlySet<string> } = {},
): Recovery[] {
  const { only, loading = new Set<string>() } = options
  const recoveries: Recovery[] = []

  for (const entry of transactionRecords(root)) {
    const own =
      only === undefined ? undefined : ownTransaction(entry.record, only)

    if (only !== undefined && own === undefined) continue

    const journal = openJournal(root, scope, entry, own)

    checkBeforeRecovery(root, scope, journal)

    const stage = stageRoute(journal.route, journal.staging)

    destinations.addRecordedStaging(stage.requested, stage.destination)

    const recovery = journalRecovery(root, scope, journal, { readers, loading })

    checkBackups(recoveries, recovery)
    recoveries.push(recovery)
  }

  return recoveries
}

// What recovery must still do for a journal that passed the checks before
// recovery. Throws for anything unexpected, as inspection does.
export function journalRecovery(
  root: PathValue,
  scope: SkillScope,
  journal: OpenedJournal,
  options: { readers: Readers; loading: ReadonlySet<string> },
): Recovery {
  const { transaction, route, staging } = journal
  const found = inspectTransaction(journal, scope === 'user')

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
        scope,
        { ...inspected, loading: options.loading },
        options.readers,
      )
    : inspected
}

// The record when it is a readable journal of the named skill.
function ownTransaction(record: string, name: string) {
  try {
    const transaction = readTransaction(record)

    return transaction.name === name ? transaction : undefined
  } catch {
    return undefined
  }
}

// A removal that recovery ends by keeping a copy moved into staging puts it
// back, so an install plans for that copy.
function removalRecovery(
  root: PathValue,
  scope: SkillScope,
  entry: Recovery,
  readers: Readers,
): Recovery {
  const reading = readers(entry.transaction.name)
  const removal = removalStep(root, scope, entry, reading, entry.loading)
  const backup = join(entry.staging, 'previous')

  return removal.action === 'keep' && stat(backup)
    ? { ...entry, removal, readers, backup }
    : { ...entry, removal, readers }
}
