import { join, dirname, basename } from 'node:path'
import {
  portablePath,
  type PathValue,
  type DestinationPlan,
  stat,
} from '../../files/index.ts'
import {
  transactionRecords,
  transactionId,
  readTransaction,
  transactionPaths,
} from '../transactions.ts'
import { type SkillRoute, decodeRoute, skillDestination } from '../routes.ts'
import { type SkillScope } from '../state/index.ts'
import { type Readers } from '../readers.ts'
import { keptStagingAdvice } from '../kept-copy.ts'
import {
  removalStep,
  copiedStaging,
  unprovenStaging,
  unprovenStagingAdvice,
} from '../removal/index.ts'
import { inspectTransaction } from './inspect.ts'
import { type Recovery, onlyDropped } from './recovery.ts'
import { checkRecoveryRoute } from './route.ts'

export function stageRoute(route: SkillRoute, stage: string): SkillRoute {
  return {
    requested: join(dirname(route.requested), basename(stage)),
    destination: stage,
  }
}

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
  const user = scope === 'user'
  const recoveries: Recovery[] = []

  for (const { record, kind } of transactionRecords(root)) {
    const id = basename(record, '.json')
    const own = only === undefined ? undefined : ownTransaction(record, only)

    if (only !== undefined && own === undefined) continue

    if (!transactionId.test(id))
      throw new Error(
        `Invalid skill transaction name ${portablePath(record)}. Inspect it before running Atlas.`,
      )

    const transaction = own ?? readTransaction(record)

    if ((transaction.removal === true) !== (kind === 'removal'))
      throw new Error(
        `Skill transaction ${portablePath(record)} is in the wrong folder. Inspect it before running Atlas.`,
      )

    const route = decodeRoute(root, scope, transaction.name, transaction.route)
    const { staging, backup } = transactionPaths(root, scope, route, id, kind)

    if (
      join(root.resolved, transaction.staging) !== staging ||
      join(root.resolved, transaction.backup) !== backup
    ) {
      throw new Error(
        `Unexpected paths in skill transaction ${portablePath(record)}. Inspect it before running Atlas.`,
      )
    }

    const stage = stageRoute(route, staging)

    // A removal deletes only entries whose identity it recorded, and it
    // moves a copy only after it checks the copy's path again. The user can
    // link the copy's path or its host folder between commands, so recovery
    // does not stop on such a link before it decides what to do. An install
    // journal without a staging identity and no adoption, or one whose
    // staging folder came with a copy, is only dropped and touches nothing
    // through its route, so the route checks do not stop it either.
    const dropped = onlyDropped(
      transaction,
      copiedStaging({ transaction, staging }),
    )

    if (!transaction.removal && !dropped) {
      checkRecoveryRoute(root, scope, route)

      skillDestination(root, scope, stage, [
        'staged/SKILL.md',
        'previous/SKILL.md',
      ])
    }

    destinations.add(stage.requested, stage.destination)

    const entry = { record, transaction, route, staging }
    const found = inspectTransaction(entry, user)

    // A journal saved before Atlas recorded its staging folder, or one that
    // came with a copied project or profile, leaves a folder at that path
    // that holds anything, which the user deletes by hand. Recovery removes
    // an empty one. A folder above the staging path that leads through a
    // link may lead to a folder of the user's, and a path Atlas cannot read
    // may hold anything, so each gets no command and stays.
    const unproven =
      transaction.identity === undefined || found.copied
        ? unprovenStaging(staging)
        : 'absent'

    const advice =
      unproven === 'absent' || unproven === 'empty'
        ? undefined
        : (unprovenStagingAdvice(staging) ??
          keptStagingAdvice(root, scope, {
            staging,
            destination: route.destination,
            removal: transaction.removal === true,
            // A journal without a staging identity never moved a copy
            // into its staging folder.
            restorable: transaction.identity !== undefined,
            tree: transaction.previous,
          }))

    const inspected = { ...found, advice }

    const recovery = transaction.removal
      ? removalRecovery(root, scope, { ...inspected, loading }, readers)
      : inspected

    if (
      recovery.backup &&
      recoveries.some(
        (prior) =>
          prior.backup && prior.route.destination === route.destination,
      )
    ) {
      throw new Error(
        `Multiple interrupted backups exist for ${portablePath(route.destination)}. Restore the intended copy before running Atlas.`,
      )
    }

    recoveries.push(recovery)
  }

  return recoveries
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
