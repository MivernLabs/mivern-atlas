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
import { checkObsolete, matchingMarker } from './retire.ts'
import { markedAdopted } from './ownership.ts'
import { marker } from './resources.ts'
import { sourceFolder, locateSource } from './sources.ts'
import {
  type RemovalJournal,
  inspectRemoval,
  removalChanged,
} from './remove-copy.ts'

// What recovery does with a journaled removal. A journal without a staging
// identity never moved the copy, so recovery only discards it.
export type RemovalStep =
  | { action: 'discard' }
  | { action: 'finish' }
  | { action: 'keep'; reason: string; unmark: boolean }

// Decides how recovery ends a journaled removal that inspectRemoval
// accepted. A copy still whole gets the checks skill remove made: Atlas keeps
// it when the skill's source folder now lies inside it, when its marker says
// Atlas adopted it, or when it no longer matches the recorded pin. A copy
// whose deletion started can only be finished.
export function removalStep(
  root: PathValue,
  scope: SkillScope,
  entry: RemovalJournal,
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

  if (!whole) return { action: 'finish' }

  if (markedAdopted(place, user))
    return {
      action: 'keep',
      reason: 'it existed before Atlas adopted it',
      unmark: matchingMarker(place, ownership, home, ownership),
    }

  if (!checkObsolete(place, ownership, home, ownership))
    return {
      action: 'keep',
      reason: 'Atlas could not verify its ownership',
      unmark: false,
    }

  return { action: 'finish' }
}

// Finishes a journaled removal from any step it reached, or puts a copy that
// recovery keeps back in place. planned is the step recovery planned to take.
export function applyRemoval(
  root: PathValue,
  scope: SkillScope,
  entry: RemovalJournal,
  options: { planned?: RemovalStep; afterRemove?: (file: string) => void } = {},
): RemovalStep {
  checkJournal(root, entry)
  inspectRemoval(entry)

  const { transaction, staging, route } = entry
  const tree = transaction.previous!
  const backup = join(staging, 'previous')
  const step = removalStep(root, scope, entry)

  if (options.planned && options.planned.action !== step.action)
    throw removalChanged(entry)

  // Without a staging identity, Atlas cannot show that it created the folder
  // at the staging path, so it leaves any folder there.
  if (step.action === 'discard') {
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
// the copy, so an interruption leaves the copy whole with its marker.
function keepCopy(
  root: PathValue,
  scope: SkillScope,
  entry: RemovalJournal,
  unmark: boolean,
): void {
  const { staging, route } = entry
  const backup = join(staging, 'previous')

  if (stat(backup)) {
    if (stat(route.destination)) throw removalChanged(entry)

    checkSkillRoute(root, scope, route)
    renameDirectoryNoReplace(backup, route.destination)
  }

  removeJournal(root, entry)

  if (stat(staging)) rmdirSync(staging)
  if (unmark) rmSync(join(route.destination, marker))
}

export function removalMessage(
  { route, staging }: RemovalJournal,
  step: RemovalStep,
  dryRun: boolean,
): string {
  const copy = portablePath(route.destination)

  if (step.action === 'discard') {
    const discarded = `${dryRun ? 'Would discard' : 'Discarded'} the record of an interrupted removal that had not started at ${copy}.`

    return stat(staging)
      ? `${discarded} ${dryRun ? 'Would leave' : 'Left'} the folder ${portablePath(staging)} because Atlas cannot show that it created it.`
      : discarded
  }

  if (step.action === 'keep') {
    const kept = `${dryRun ? 'Would keep' : 'Kept'} skill copy at ${copy} from an interrupted removal because ${step.reason}.`

    return step.unmark
      ? `${kept} ${dryRun ? 'Would remove' : 'Removed'} the ${marker} file that Atlas added to it.`
      : kept
  }

  return `${dryRun ? 'Would finish' : 'Finished'} interrupted removal of skill copy at ${copy}.`
}
