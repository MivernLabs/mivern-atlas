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
import { moveInPlace } from './update-in-place.ts'
import { removeUnfinished } from './unfinished-staging.ts'
import { type Readers } from './readers.ts'
import { deleteAdvice } from './kept-copy.ts'
import { type RemovalStep, applyRemoval, removalStep } from './remove-finish.ts'
import {
  removalMessage,
  discardMessage,
  copiedReason,
} from './remove-messages.ts'
import { emptyFolder } from './remove-copy.ts'

export type Recovery = Journal & {
  route: SkillRoute
  staging: string
  backup?: string
  published?: boolean
  // An in-place update that moved some files. Recovery moves the rest.
  resume?: boolean
  // The command that deletes a folder recovery leaves, as a sentence.
  advice?: string
  // For a removal, the folders that hosts still selected for each skill read.
  readers?: Readers
  // For a removal, the source folders of the skills the scope selects or the
  // command loads.
  loading?: ReadonlySet<string>
  adopted?: boolean
  // An install journal whose staging folder came with a copied project or
  // profile. Recovery drops it.
  copied?: boolean
  removal?: RemovalStep
}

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
    // does not stop on such a link before it decides what to do.
    if (!transaction.removal) {
      checkSkillRoute(root, scope, route)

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
    // an empty one.
    const advice =
      (transaction.identity === undefined || found.copied) &&
      stat(staging) &&
      !emptyFolder(staging)
        ? deleteAdvice(root, scope, staging)
        : undefined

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

export function recoveryMessage(entry: Recovery, dryRun: boolean): string {
  const { transaction, staging, route, backup, published } = entry

  if (entry.removal) return removalMessage(entry, entry.removal, dryRun)

  if (entry.copied)
    return discardMessage(
      `the record of an interrupted install at ${portablePath(route.destination)} because ${copiedReason}`,
      entry,
      dryRun,
    )

  // Without a staging identity, Atlas cannot show that it created the folder
  // at the staging path, so recovery removes it only while it is empty.
  if (transaction.identity === undefined && !transaction.adoption)
    return discardMessage(
      `the record of an interrupted install at ${portablePath(route.destination)}`,
      entry,
      dryRun,
    )

  if (entry.resume)
    return `${dryRun ? 'Would finish' : 'Finished'} interrupted in-place update of skill copy at ${portablePath(route.destination)}.`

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
    applyRemoval(root, scope, entry, {
      readers: entry.readers ?? (() => new Set()),
      loading: entry.loading,
      planned: entry.removal,
      afterRemove,
    })

    return
  }

  writePath(root, entry.staging, false)
  checkJournal(root, entry)

  const verified = inspectTransaction(
    {
      ...entry,
      backup: undefined,
      published: undefined,
      resume: undefined,
      adopted: undefined,
    },
    scope === 'user',
  )

  const { staging, transaction, route } = verified
  const staged = join(staging, 'staged')

  // rmdir removes only an empty folder, so this keeps a copied staging
  // folder that holds anything.
  if (verified.copied) {
    removeJournal(root, entry)

    if (emptyFolder(staging)) rmdirSync(staging)

    return
  }

  if (verified.backup) {
    checkSkillRoute(root, scope, route)

    if (stat(route.destination))
      throw new Error(
        `${portablePath(route.destination)} appeared during skill recovery. Rerun the command.`,
      )

    renameDirectoryNoReplace(verified.backup, route.destination)
  }

  if (verified.resume) {
    checkSkillRoute(root, scope, route)
    moveInPlace(verified, staged)
  }

  // Without a staging identity, nothing was published, and any folder at the
  // staging path stays because Atlas cannot show that it created it.
  if (transaction.identity !== undefined && stat(staging)) {
    transaction.cleaning = true
    replaceFile(entry.record, JSON.stringify(transaction) + '\n')
    const backup = join(staging, 'previous')

    if (fileIdentity(staging) !== transaction.identity) {
      throw new Error(
        `Skill staging directory ${portablePath(staging)} changed. Inspect it for manual recovery.`,
      )
    }

    // After an exchange, the staged folder holds the copy it replaced. After
    // an in-place update, it holds the folders the moved files left.
    const stagedTree =
      verified.published && !transaction.inPlace
        ? transaction.previous
        : transaction.publication?.tree

    // inspectTransaction verified what remains, including after an
    // interrupted cleanup, so removal skips entries already gone.
    if (stat(staged) && stagedTree === undefined)
      removeUnfinished(staged, afterRemove)
    else if (stat(staged))
      removeTree(staged, remainingTree(staged, stagedTree!), afterRemove)
    if (verified.published && stat(backup))
      removeTree(
        backup,
        remainingTree(backup, transaction.previous!),
        afterRemove,
      )

    rmdirSync(staging)
  }

  // rmdir removes only an empty folder, so this keeps anything else at the
  // staging path of a journal without a staging identity.
  if (transaction.identity === undefined && emptyFolder(staging))
    rmdirSync(staging)

  if (!verified.published && !verified.adopted) removeJournal(root, entry)
}

export function recoverSkills(
  root: PathValue,
  scope: SkillScope,
  recoveries: Recovery[],
): string[] {
  return recoveries.map((entry) => {
    // applyRemoval checks a removal's route itself before it moves a copy.
    if (!entry.transaction.removal) checkSkillRoute(root, scope, entry.route)

    // The message describes the staging folder as recovery found it.
    const message = recoveryMessage(entry, false)
    cleanTransaction(root, scope, entry)

    return message
  })
}
