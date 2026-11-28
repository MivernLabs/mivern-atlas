import { join, dirname, basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, rmdirSync, rmSync } from 'node:fs'
import {
  portablePath,
  type PathValue,
  stat,
  fileIdentity,
  createFile,
  replaceFile,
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
  type RemovalOwnership,
  transactionPaths,
} from './transactions.ts'
import {
  snapshot,
  matchesTree,
  matchesRemainingTree,
} from './transaction-tree.ts'

// A skill copy removal runs in three steps. Each copy first gets a journal
// in .atlas/skill-removals with its verified tree, the pin it matched and an
// empty staging folder.
// Atlas then writes the skill state. Last, it moves each copy into its staging
// folder, deletes the recorded tree and removes the journal. Recovery repeats
// the source folder and ownership checks before it finishes a removal. A tree
// that changed stays for manual review.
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
  ownership: RemovalOwnership
  owned: () => boolean
  afterStaging?: () => void
}): RemovalJournal {
  const { root, scope, name, route, ownership, owned, afterStaging } = options

  const { record, staging, backup } = transactionPaths(
    root,
    scope,
    route,
    randomUUID(),
    'removal',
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
    ownership,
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
  // Read before any other step, so a folder that replaces the new one is
  // never recorded as Atlas's.
  const created = fileIdentity(staging)!

  try {
    afterStaging?.()
    transaction.identity = created
    replaceFile(record, JSON.stringify(transaction) + '\n')
  } catch (error) {
    if (fileIdentity(staging) === created && emptyFolder(staging))
      rmdirSync(staging)

    rmSync(record, { force: true })

    throw error
  }

  return { record, transaction, route, staging }
}

// Checks that an interrupted removal left only what its journal describes.
export function inspectRemoval(entry: RemovalJournal): void {
  const { transaction, staging, route } = entry
  const tree = transaction.previous
  const backup = join(staging, 'previous')
  const fail = () => removalChanged(entry)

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

export function removalChanged({
  record,
  staging,
  route,
}: RemovalJournal): Error {
  return new Error(
    `Unexpected or modified content in skill transaction ${portablePath(record)}. Inspect ${portablePath(staging)} and ${portablePath(route.destination)} for manual recovery.`,
  )
}

// A real, empty folder. Atlas creates each staging folder empty before it
// records the folder's identity in the journal.
export function emptyFolder(path: string): boolean {
  return stat(path)?.isDirectory() === true && readdirSync(path).length === 0
}
