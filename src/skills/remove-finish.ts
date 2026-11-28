import { join } from 'node:path'
import { rmdirSync, rmSync } from 'node:fs'
import {
  portablePath,
  type PathValue,
  stat,
  renameDirectoryNoReplace,
  inside,
  tryPhysicalPath,
} from '../files/index.ts'
import { type SkillScope } from './state/index.ts'
import { checkSkillRoute } from './routes.ts'
import { checkJournal, removeJournal } from './transactions.ts'
import { matchesTree, remainingTree, removeTree } from './transaction-tree.ts'
import { checkObsolete, matchingMarker } from './ownership.ts'
import { deleteAdvice } from './kept-copy.ts'
import { type Readers } from './readers.ts'
import { marker } from './resources.ts'
import { sourceFolder, locateSource } from './sources.ts'
import {
  type RemovalJournal,
  inspectRemoval,
  removalChanged,
  emptyFolder,
} from './remove-copy.ts'

// What recovery does with a journaled removal. A journal without a staging
// identity never moved the copy, so recovery only discards it.
export type RemovalStep =
  | { action: 'discard' }
  | { action: 'finish' }
  | { action: 'keep'; reason: string; unmark: boolean; advice?: string }

// Decides how recovery ends a journaled removal that inspectRemoval
// accepted. Skill remove journals a copy only after this machine's install
// record and the pin showed that Atlas created it, and the journal records
// the folder's tree with its identity. A copy still whole gets the checks a
// fresh removal makes: Atlas keeps it when the skill's source folder now lies
// inside it, when a host the skill is still selected for reads it, or when
// it no longer matches the recorded pin. reading holds the physical folders
// those hosts read. A copy whose deletion started is finished, unless such a
// host now reads its folder, which stops recovery.
export function removalStep(
  root: PathValue,
  scope: SkillScope,
  entry: RemovalJournal,
  reading: ReadonlySet<string>,
): RemovalStep {
  const { transaction, staging, route } = entry

  if (transaction.identity === undefined) return { action: 'discard' }

  const backup = join(staging, 'previous')
  const place = stat(backup) ? backup : route.destination

  if (!stat(place)) return { action: 'finish' }

  const user = scope === 'user'
  const home = user ? root : undefined
  const ownership = transaction.ownership!
  const whole = matchesTree(place, transaction.previous)
  const physical = (path: string) => tryPhysicalPath(path) ?? path

  const source = sourceFolder(ownership.source, (path) =>
    locateSource(root.written, root, user, path),
  )

  if (source !== undefined && inside(physical(place), physical(source))) {
    if (!whole) throw removalChanged(entry)

    return {
      action: 'keep',
      reason: "it is the skill's source folder",
      unmark: matchingMarker(place, ownership, home, ownership),
    }
  }

  const read = reading.has(physical(route.destination))

  if (!whole && read) throw readWhileRemoved(root, scope, entry)
  if (!whole) return { action: 'finish' }

  if (read)
    return {
      action: 'keep',
      reason: 'other selected hosts read it',
      unmark: false,
    }

  if (!checkObsolete(place, ownership, home, ownership))
    return {
      action: 'keep',
      reason: 'Atlas could not verify its ownership',
      unmark: false,
      advice: deleteAdvice(root, scope, route.destination),
    }

  return { action: 'finish' }
}

// A removal deleted part of a copy, and a host the skill is still selected
// for now reads the copy's folder, as after the user links one host's folder
// to another's. Atlas neither deletes the rest nor puts a partial copy where
// that host reads it.
function readWhileRemoved(
  root: PathValue,
  scope: SkillScope,
  { route, staging, transaction }: RemovalJournal,
): Error {
  return new Error(
    `An interrupted removal deleted part of the skill copy at ${portablePath(route.destination)}, and a host that skill ${transaction.name} is still selected for now reads that folder. Atlas left the rest of the copy in ${portablePath(staging)}. Undo the link that points that host at the folder and rerun the command, or delete the rest of the copy and rerun the command.${deleteAdvice(root, scope, staging)}`,
  )
}

// Finishes a journaled removal from any step it reached, or puts a copy that
// recovery keeps back in place. planned is the step recovery planned to take.
// readers gives the folders that hosts still selected for the skill read,
// which Atlas reads again right before it deletes anything.
export function applyRemoval(
  root: PathValue,
  scope: SkillScope,
  entry: RemovalJournal,
  options: {
    readers: Readers
    planned?: RemovalStep
    afterRemove?: (file: string) => void
  },
): RemovalStep {
  checkJournal(root, entry)
  inspectRemoval(entry)

  const { transaction, staging, route } = entry
  const tree = transaction.previous!
  const backup = join(staging, 'previous')
  const reading = options.readers(transaction.name)
  const step = removalStep(root, scope, entry, reading)

  if (options.planned && options.planned.action !== step.action)
    throw removalChanged(entry)

  // Without a staging identity, Atlas cannot show that it created the folder
  // at the staging path. rmdir removes only an empty folder, so Atlas removes
  // it while it is empty and leaves anything else there.
  if (step.action === 'discard') {
    if (emptyFolder(staging)) rmdirSync(staging)

    removeJournal(root, entry)

    return step
  }

  if (step.action === 'keep') {
    keepCopy(root, scope, entry, step.unmark)

    return step
  }

  if (stat(route.destination)) {
    checkSkillRoute(root, scope, route)
    renameDirectoryNoReplace(route.destination, backup)
  }

  if (stat(backup))
    removeTree(backup, remainingTree(backup, tree), options.afterRemove)

  if (stat(staging)) rmdirSync(staging)

  removeJournal(root, entry)

  return step
}

// Moves a kept copy back if needed, then drops the journal before it touches
// the copy, so an interruption leaves the copy whole with its marker. Atlas
// removes the marker only while its bytes are still the ones Atlas wrote.
function keepCopy(
  root: PathValue,
  scope: SkillScope,
  entry: RemovalJournal,
  unmark: boolean,
): void {
  const { staging, route, transaction } = entry
  const ownership = transaction.ownership!
  const home = scope === 'user' ? root : undefined
  const backup = join(staging, 'previous')

  if (stat(backup)) {
    if (stat(route.destination)) throw removalChanged(entry)

    checkSkillRoute(root, scope, route)
    renameDirectoryNoReplace(backup, route.destination)
  }

  removeJournal(root, entry)

  if (stat(staging)) rmdirSync(staging)

  if (unmark && matchingMarker(route.destination, ownership, home, ownership))
    rmSync(join(route.destination, marker))
}

export function removalMessage(
  { route, staging, advice }: RemovalJournal & { advice?: string },
  step: RemovalStep,
  dryRun: boolean,
): string {
  const copy = portablePath(route.destination)

  if (step.action === 'discard')
    return discardMessage(
      `the record of an interrupted removal that had not started at ${copy}`,
      { staging, advice },
      dryRun,
    )

  if (step.action === 'keep') {
    const kept = `${dryRun ? 'Would keep' : 'Kept'} skill copy at ${copy} from an interrupted removal because ${step.reason}.`

    const unmarked = step.unmark
      ? ` ${dryRun ? 'Would remove' : 'Removed'} the ${marker} file that Atlas added to it.`
      : ''

    return `${kept}${unmarked}${step.advice ?? ''}`
  }

  return `${dryRun ? 'Would finish' : 'Finished'} interrupted removal of skill copy at ${copy}.`
}

// What recovery says when it drops a journal without a staging identity.
// advice is set when the folder at the staging path holds anything, so
// Atlas leaves it. An empty folder there is removed.
export function discardMessage(
  record: string,
  { staging, advice }: { staging: string; advice?: string },
  dryRun: boolean,
): string {
  const discarded = `${dryRun ? 'Would discard' : 'Discarded'} ${record}.`

  if (advice !== undefined)
    return `${discarded} ${dryRun ? 'Would leave' : 'Left'} the folder ${portablePath(staging)} because Atlas cannot show that it created it.${advice}`

  return emptyFolder(staging)
    ? `${discarded} ${dryRun ? 'Would remove' : 'Removed'} its empty staging folder.`
    : discarded
}
