import { join } from 'node:path'
import { rmdirSync } from 'node:fs'
import {
  portablePath,
  type PathValue,
  stat,
  fileIdentity,
  writePath,
  renameDirectoryNoReplace,
  replaceFile,
} from '../files/index.ts'
import { type Journal, checkJournal, removeJournal } from './transactions.ts'
import { type SkillRoute, checkSkillRoute } from './routes.ts'
import { type SkillScope } from './state/index.ts'
import { remainingTree, removeTree } from './transaction-tree.ts'
import { inspectTransaction } from './inspect-transaction.ts'
import { moveInPlace } from './update-in-place.ts'
import { removeUnfinished } from './unfinished-staging.ts'
import { type Readers } from './readers.ts'
import { applyRemoval } from './remove-finish.ts'
import { type RemovalStep } from './removal-step.ts'
import {
  removalMessage,
  discardMessage,
  copiedReason,
} from './remove-messages.ts'
import { emptyFolder } from './remove-copy.ts'

export { planRecovery, stageRoute } from './plan-recovery.ts'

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
