import { join, dirname, basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, rmdirSync, rmSync } from 'node:fs'
import { type OutputPart } from '../../output/index.ts'
import {
  portablePath,
  type PathValue,
  stat,
  fileIdentity,
  physicalPath,
  createFile,
  replaceFile,
} from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import {
  type SkillRoute,
  checkSkillRoute,
  recordRoute,
  relativePath,
  skillDestination,
} from '../routes.ts'
import {
  type Journal,
  type SkillTransaction,
  type RemovalOwnership,
  transactionPaths,
} from '../transactions.ts'
import {
  snapshot,
  matchesTree,
  matchesRemainingTree,
} from '../transaction-tree.ts'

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
// The copy's path is not checked here. Before the move, removalStep keeps a
// copy the user changed. After the move, recovery deletes only the staged
// files and leaves whatever now sits at that path.
export function inspectRemoval(entry: RemovalJournal): void {
  const { transaction, staging } = entry
  const tree = transaction.previous
  const backup = join(staging, 'previous')
  const fail = () => removalChanged(entry)

  // The journal was saved before Atlas recorded its staging folder, so the
  // copy is untouched. Recovery drops the journal and removes the folder only
  // while it is empty.
  if (transaction.identity === undefined) return

  // Atlas removes the staging folder only after it deleted the staged copy,
  // or when it withdraws a journal before it moved anything.
  if (!stat(staging)) return

  // A copied project or profile carries the journal with a copy of the
  // staging folder. Recovery drops such a journal.
  if (copiedStaging(entry)) return

  if (
    !stat(staging)?.isDirectory() ||
    fileIdentity(staging) !== transaction.identity
  )
    throw fail()

  const children = readdirSync(staging)

  if (children.some((child) => child !== 'previous')) throw fail()

  if (children.includes('previous') && !matchesRemainingTree(backup, tree))
    throw fail()
}

// Whether the folder at the journal's staging path is a folder, but not the
// one the journal recorded, as after a copy of the project or profile.
// Nothing in it is Atlas's own on this machine. Install and removal journals
// share this rule.
export function copiedStaging({
  transaction,
  staging,
}: {
  transaction: SkillTransaction
  staging: string
}) {
  return (
    transaction.identity !== undefined &&
    stat(staging)?.isDirectory() === true &&
    fileIdentity(staging) !== transaction.identity
  )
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

// Whether recovery removes the folder at the staging path of a journal
// whose staging folder it cannot show it created. rmdir removes only an
// empty folder, and a folder above the staging path that leads through a
// link may lead to a folder of the user's, so such a folder stays.
export function removableStaging(path: string): boolean {
  return unprovenStaging(path) === 'empty'
}

// What sits at the staging path of a journal whose staging folder Atlas
// cannot show it created. linked means a folder above the path leads through
// a link, which Atlas checks before it lists the folder. unreadable means
// Atlas cannot resolve the folders above the path, read the entry or list
// the folder, which may then hold anything.
export function unprovenStaging(
  path: string,
): 'absent' | 'linked' | 'unreadable' | 'empty' | 'other' {
  const parent = parentRoute(path)

  try {
    if (!stat(path)) return 'absent'
  } catch {
    return parent === 'linked' ? 'linked' : 'unreadable'
  }

  if (parent !== 'plain') return parent

  try {
    return emptyFolder(path) ? 'empty' : 'other'
  } catch {
    return 'unreadable'
  }
}

// The advice for such a folder that Atlas leaves without a command, or
// undefined when it gives the usual advice.
export function unprovenStagingAdvice(path: string): OutputPart[] | undefined {
  const found = unprovenStaging(path)

  if (found === 'linked') return linkedStagingAdvice
  if (found === 'unreadable') return unreadableStagingAdvice
}

// Whether a folder above path leads through a link. A link at path itself
// gets the command that deletes only that link. When Atlas cannot resolve
// the folders above it, a link it can still see among them, such as one to a
// folder it may not search, makes the path linked. Anything else is
// unreadable, because it may lead anywhere.
function parentRoute(path: string): 'plain' | 'linked' | 'unreadable' {
  const parent = dirname(path)

  try {
    if (visibleLink(parent)) return 'linked'

    // Resolution can fail even when no entry was found to be a link.
    physicalPath(parent)
  } catch {
    return 'unreadable'
  }

  return 'plain'
}

// Whether a folder along path, from the top, is a link, read without
// following links until Atlas cannot read the next one.
function visibleLink(path: string): boolean {
  const parent = dirname(path)

  if (parent !== path && visibleLink(parent)) return true

  return stat(path)?.isSymbolicLink() === true
}

// The advice for such a staging folder when a folder above it leads
// through a link.
export const linkedStagingAdvice: OutputPart[] = [
  '\nIts path leads through a link, so Atlas gives no command that deletes it.',
]

const unreadableStagingAdvice: OutputPart[] = [
  '\nAtlas cannot read what it holds, so Atlas gives no command that deletes it.',
]
