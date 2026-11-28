import { join, dirname, basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, rmdirSync } from 'node:fs'
import {
  portablePath,
  type PathValue,
  stat,
  fileIdentity,
  createFile,
  replaceFile,
  renameDirectoryNoReplace,
} from '../files/index.ts'
import { type SkillScope } from './state/index.ts'
import {
  type SkillRoute,
  checkSkillRoute,
  recordRoute,
  relativePath,
  skillDestination,
} from './routes.ts'
import {
  type Journal,
  type SkillTransaction,
  transactionPaths,
  checkJournal,
  removeJournal,
} from './transactions.ts'
import {
  snapshot,
  matchesTree,
  matchesRemainingTree,
  remainingTree,
  removeTree,
} from './transaction-tree.ts'

// A skill copy removal runs in three steps. Each copy first gets a journal
// with its verified tree and an empty staging folder. Atlas then writes the
// skill state. Last, it moves each copy into its staging folder, deletes the
// recorded tree and removes the journal. Recovery always finishes a journaled
// removal, because the journal only names a copy that matched its pinned
// files. A tree that changed stays for manual review.
export type RemovalJournal = Journal & {
  route: SkillRoute
  staging: string
}

// owned checks the copy against its pin after Atlas records its tree, so the
// journal names only a verified copy.
export function journalRemoval(options: {
  root: PathValue
  scope: SkillScope
  name: string
  route: SkillRoute
  owned: () => boolean
  afterStaging?: () => void
}): RemovalJournal {
  const { root, scope, name, route, owned, afterStaging } = options

  const { record, staging, backup } = transactionPaths(
    root,
    scope,
    route,
    randomUUID(),
  )

  const stage = {
    requested: join(dirname(route.requested), basename(staging)),
    destination: staging,
  }

  skillDestination(root, scope, stage, ['previous/SKILL.md'])
  checkSkillRoute(root, scope, route)

  const transaction: SkillTransaction = {
    name,
    route: recordRoute(root, route),
    staging: relativePath(root, staging),
    backup: relativePath(root, backup),
    removal: true,
    previous: snapshot(route.destination),
  }

  if (!owned() || !matchesTree(route.destination, transaction.previous))
    throw new Error(
      `Skill copy at ${portablePath(route.destination)} changed during removal. Rerun the command.`,
    )

  if (stat(staging) || !createFile(record, JSON.stringify(transaction) + '\n'))
    throw new Error(
      `Skill transaction path already exists at ${portablePath(staging)} or ${portablePath(record)}. Rerun the command.`,
    )

  mkdirSync(staging)
  afterStaging?.()
  transaction.identity = fileIdentity(staging)!
  replaceFile(record, JSON.stringify(transaction) + '\n')

  return { record, transaction, route, staging }
}

// Checks that an interrupted removal left only what its journal describes.
export function inspectRemoval(entry: RemovalJournal): void {
  const { record, transaction, staging, route } = entry
  const tree = transaction.previous
  const backup = join(staging, 'previous')

  const fail = () =>
    new Error(
      `Unexpected or modified content in skill transaction ${portablePath(record)}. Inspect ${portablePath(staging)} and ${portablePath(route.destination)} for manual recovery.`,
    )

  // The journal was saved before Atlas recorded its staging folder, so the
  // copy is untouched and the folder, if Atlas created it, is still empty.
  if (transaction.identity === undefined) {
    if (stat(staging) && !emptyFolder(staging)) throw fail()

    return
  }

  if (!stat(staging)) {
    if (stat(route.destination)) throw fail()

    return
  }

  if (
    !stat(staging)?.isDirectory() ||
    fileIdentity(staging) !== transaction.identity
  )
    throw fail()

  const children = readdirSync(staging)

  if (children.some((child) => child !== 'previous')) throw fail()

  const moved = children.includes('previous')

  if (moved && (stat(route.destination) || !matchesRemainingTree(backup, tree)))
    throw fail()
  if (
    !moved &&
    stat(route.destination) &&
    !matchesTree(route.destination, tree)
  )
    throw fail()
}

// Finishes a journaled removal from any step it reached.
export function applyRemoval(
  root: PathValue,
  scope: SkillScope,
  entry: RemovalJournal,
  afterRemove?: (file: string) => void,
): void {
  checkJournal(root, entry)
  inspectRemoval(entry)

  const { transaction, staging, route } = entry
  const tree = transaction.previous!
  const backup = join(staging, 'previous')

  if (transaction.identity !== undefined) {
    if (stat(route.destination)) {
      checkSkillRoute(root, scope, route)
      renameDirectoryNoReplace(route.destination, backup)
    }

    if (stat(backup))
      removeTree(backup, remainingTree(backup, tree), afterRemove)
  }

  if (stat(staging)) rmdirSync(staging)

  removeJournal(root, entry)
}

// A real, empty folder. Atlas creates each staging folder empty before it
// records the folder's identity in the journal.
export function emptyFolder(path: string): boolean {
  return stat(path)?.isDirectory() === true && readdirSync(path).length === 0
}

export function removalMessage(
  { route, transaction }: RemovalJournal,
  dryRun: boolean,
): string {
  if (transaction.identity === undefined)
    return `${dryRun ? 'Would discard' : 'Discarded'} the record of an interrupted removal that had not started at ${portablePath(route.destination)}.`

  return `${dryRun ? 'Would finish' : 'Finished'} interrupted removal of skill copy at ${portablePath(route.destination)}.`
}
