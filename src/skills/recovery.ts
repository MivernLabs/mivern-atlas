import { join, dirname, basename } from 'node:path'
import { rmdirSync } from 'node:fs'
import {
  portablePath,
  type PathValue,
  type DestinationPlan,
  stat,
  fileIdentity,
  writePath,
  renameDirectoryNoReplace,
  replaceFile,
} from '../files/index.ts'
import {
  type Journal,
  transactionRecords,
  transactionId,
  readTransaction,
  transactionPaths,
  checkJournal,
  removeJournal,
} from './transactions.ts'
import {
  type SkillRoute,
  decodeRoute,
  checkSkillRoute,
  skillDestination,
} from './routes.ts'
import { type SkillScope } from './state/index.ts'
import { remainingTree, removeTree } from './transaction-tree.ts'
import { inspectTransaction } from './inspect-transaction.ts'
import {
  type RemovalStep,
  applyRemoval,
  removalMessage,
  removalStep,
} from './remove-finish.ts'

export type Recovery = Journal & {
  route: SkillRoute
  staging: string
  backup?: string
  published?: boolean
  adopted?: boolean
  removal?: RemovalStep
}

export function stageRoute(route: SkillRoute, stage: string): SkillRoute {
  return {
    requested: join(dirname(route.requested), basename(stage)),
    destination: stage,
  }
}

export function planRecovery(
  root: PathValue,
  scope: SkillScope,
  destinations: DestinationPlan,
): Recovery[] {
  const user = scope === 'user'
  const recoveries: Recovery[] = []

  for (const record of transactionRecords(root)) {
    const id = basename(record, '.json')

    if (!transactionId.test(id))
      throw new Error(
        `Invalid skill transaction name ${portablePath(record)}. Inspect it before running Atlas.`,
      )

    const transaction = readTransaction(record)
    const route = decodeRoute(root, scope, transaction.name, transaction.route)
    const { staging, backup } = transactionPaths(root, scope, route, id)

    if (
      join(root.resolved, transaction.staging) !== staging ||
      join(root.resolved, transaction.backup) !== backup
    ) {
      throw new Error(
        `Unexpected paths in skill transaction ${portablePath(record)}. Inspect it before running Atlas.`,
      )
    }

    checkSkillRoute(root, scope, route)
    const stage = stageRoute(route, staging)
    destinations.add(stage.requested, stage.destination)

    skillDestination(root, scope, stage, [
      'staged/SKILL.md',
      'previous/SKILL.md',
    ])

    const entry = { record, transaction, route, staging }
    const inspected = inspectTransaction(entry, user)

    const recovery = transaction.removal
      ? { ...inspected, removal: removalStep(root, scope, entry) }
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

export function recoveryMessage(entry: Recovery, dryRun: boolean): string {
  const { transaction, staging, route, backup, published } = entry

  if (entry.removal) return removalMessage(entry, entry.removal, dryRun)

  // Without a staging identity, Atlas cannot show that it created the folder
  // at the staging path, so recovery leaves it.
  if (transaction.identity === undefined && !transaction.adoption) {
    const discarded = `${dryRun ? 'Would discard' : 'Discarded'} the record of an interrupted install at ${portablePath(route.destination)}.`

    return stat(staging)
      ? `${discarded} ${dryRun ? 'Would leave' : 'Left'} the folder ${portablePath(staging)} because Atlas cannot show that it created it.`
      : discarded
  }

  if (transaction.adoption) {
    return `${dryRun ? 'Would verify' : 'Verified'} interrupted skill adoption at ${portablePath(route.destination)}. Rerun atlas skill add if the selection was not saved.`
  }

  if (published)
    return `${dryRun ? 'Would recover' : 'Recovered'} recorded skill publication at ${portablePath(route.destination)}.`

  return backup
    ? `${dryRun ? 'Would restore' : 'Restored'} interrupted skill backup to ${portablePath(route.destination)}.`
    : `${dryRun ? 'Would clean' : 'Cleaned'} recorded skill staging at ${portablePath(staging)}.`
}

export function cleanTransaction(
  root: PathValue,
  scope: SkillScope,
  entry: Recovery,
  afterRemove?: (file: string) => void,
): void {
  if (entry.transaction.removal) {
    applyRemoval(root, scope, entry, { planned: entry.removal, afterRemove })

    return
  }

  writePath(root, entry.staging, false)
  checkJournal(root, entry)

  const verified = inspectTransaction(
    { ...entry, backup: undefined, published: undefined, adopted: undefined },
    scope === 'user',
  )

  const { staging, transaction, route } = verified

  if (verified.backup) {
    checkSkillRoute(root, scope, route)

    if (stat(route.destination))
      throw new Error(
        `${portablePath(route.destination)} appeared during skill recovery. Rerun the command.`,
      )

    renameDirectoryNoReplace(verified.backup, route.destination)
  }

  // Without a staging identity, nothing was published, and any folder at the
  // staging path stays because Atlas cannot show that it created it.
  if (transaction.identity !== undefined && stat(staging)) {
    transaction.cleaning = true
    replaceFile(entry.record, JSON.stringify(transaction) + '\n')
    const staged = join(staging, 'staged')
    const backup = join(staging, 'previous')

    if (fileIdentity(staging) !== transaction.identity) {
      throw new Error(
        `Skill staging directory ${portablePath(staging)} changed. Inspect it for manual recovery.`,
      )
    }

    const stagedTree = verified.published
      ? transaction.previous
      : transaction.publication?.tree

    // inspectTransaction verified what remains, including after an
    // interrupted cleanup, so removal skips entries already gone.
    if (stat(staged))
      removeTree(staged, remainingTree(staged, stagedTree!), afterRemove)
    if (verified.published && stat(backup))
      removeTree(
        backup,
        remainingTree(backup, transaction.previous!),
        afterRemove,
      )

    rmdirSync(staging)
  }

  if (!verified.published && !verified.adopted) removeJournal(root, entry)
}

export function recoverSkills(
  root: PathValue,
  scope: SkillScope,
  recoveries: Recovery[],
): string[] {
  return recoveries.map((entry) => {
    checkSkillRoute(root, scope, entry.route)
    cleanTransaction(root, scope, entry)

    return recoveryMessage(entry, false)
  })
}
