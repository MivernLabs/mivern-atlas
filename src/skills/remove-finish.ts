import { join } from 'node:path'
import { rmdirSync, rmSync } from 'node:fs'
import {
  portablePath,
  type PathValue,
  stat,
  renameDirectoryNoReplace,
  tryPhysicalPath,
} from '../files/index.ts'
import { type SkillScope } from './state/index.ts'
import { checkSkillRoute } from './routes.ts'
import { checkJournal, removeJournal } from './transactions.ts'
import { matchesTree, remainingTree, removeTree } from './transaction-tree.ts'
import { checkObsolete, matchingMarker } from './ownership.ts'
import { deleteAdvice, heldSource } from './kept-copy.ts'
import { type Readers } from './readers.ts'
import { marker } from './resources.ts'
import { sourceFolder, locateSource } from './sources.ts'
import {
  type RemovalJournal,
  inspectRemoval,
  removalChanged,
  emptyFolder,
  copiedStaging,
} from './remove-copy.ts'

// What recovery does with a journaled removal. A journal without a staging
// identity never moved the copy, so recovery only discards it. leaves marks
// a removal that deletes only its staged files and leaves the folder that
// now sits at the copy's path. drop ends a journal whose staging folder is
// gone, which leaves the copy's path as it is.
export type RemovalStep =
  | { action: 'discard' }
  | { action: 'disown'; advice?: string }
  | { action: 'finish'; leaves?: true }
  | { action: 'drop' }
  | { action: 'keep'; reason: string; unmark: boolean; advice?: string }

// Decides how recovery ends a journaled removal that inspectRemoval
// accepted. Skill remove journals a copy only after this machine's install
// record and the pin showed that Atlas created it, and the journal records
// the folder's tree with its identity.
//
// A copy Atlas has not moved yet gets the checks a fresh removal makes:
// Atlas keeps it when the skill's source folder lies inside it, when a host
// the skill is still selected for reads it, when the user changed it after
// the interruption, or when it no longer matches the recorded pin. reading
// holds the physical folders those hosts read.
//
// Once Atlas moved the copy into its staging folder, the staged files are
// Atlas's own. Recovery deletes them whatever happened between commands and
// leaves whatever now sits at the copy's path. Only a staged copy that holds
// the skill's source folder goes back.
//
// loading holds the source folders of the other skills that the scope
// selects or the current command loads. Recovery never deletes a copy that is
// or holds one of them, as for the skill's own source folder, and gives the
// command that deletes it, as a fresh removal does.
export function removalStep(
  root: PathValue,
  scope: SkillScope,
  entry: RemovalJournal,
  reading: ReadonlySet<string>,
  loading: ReadonlySet<string> = new Set(),
): RemovalStep {
  const { transaction, staging, route } = entry

  if (transaction.identity === undefined) return { action: 'discard' }

  // The staging folder came with a copy of the project or profile. Recovery
  // drops the journal, removes the folder while it is empty and leaves the
  // copy's path as it is.
  if (copiedStaging(entry))
    return {
      action: 'disown',
      advice: emptyFolder(staging)
        ? undefined
        : deleteAdvice(root, scope, staging),
    }

  const present = stat(route.destination) !== undefined

  if (!stat(staging)) return present ? { action: 'drop' } : { action: 'finish' }

  const backup = join(staging, 'previous')
  const moved = stat(backup) !== undefined
  const place = moved ? backup : route.destination

  if (!stat(place)) return { action: 'finish' }

  const user = scope === 'user'
  const home = user ? root : undefined
  const ownership = transaction.ownership!
  const whole = unchangedTree(place, transaction.previous)
  const physical = (path: string) => tryPhysicalPath(path) ?? path
  const routed = routeHolds(root, scope, route)

  const source = sourceFolder(ownership.source, (path) =>
    locateSource(root.written, root, user, path),
  )

  const held = heldSource(place, source, loading)
  const read = reading.has(physical(route.destination))

  // Atlas never deletes a source folder. A staged copy that holds one goes
  // back to its path, and recovery stops when it cannot. Atlas removes the
  // marker only through the path it recorded, and never from a copy that a
  // host still selected for the skill reads.
  if (held) {
    if (moved && !whole) throw removalChanged(entry)

    if (read)
      return {
        action: 'keep',
        reason: 'other selected hosts read it',
        unmark: false,
      }

    return {
      action: 'keep',
      reason: held.reason,
      unmark: routed && matchingMarker(place, ownership, home, ownership),
      advice: held.advise
        ? deleteAdvice(root, scope, route.destination)
        : undefined,
    }
  }

  // Atlas moved the copy away, so whatever sits at its path now came from
  // the user, a host change or another Atlas version. Atlas leaves it.
  if (moved)
    return present ? { action: 'finish', leaves: true } : { action: 'finish' }

  if (read)
    return {
      action: 'keep',
      reason: 'other selected hosts read it',
      unmark: false,
    }

  const advice = deleteAdvice(root, scope, route.destination)

  // Atlas moves a copy only through the path it recorded. The user linked
  // the copy or a folder above it elsewhere after the interruption.
  if (!routed)
    return {
      action: 'keep',
      reason: 'its path now leads through a link',
      unmark: false,
      advice,
    }

  if (!whole)
    return {
      action: 'keep',
      reason: 'it changed after the removal was interrupted',
      unmark: false,
      advice,
    }

  if (!checkObsolete(place, ownership, home, ownership))
    return {
      action: 'keep',
      reason: 'Atlas could not verify its ownership',
      unmark: false,
      advice,
    }

  return { action: 'finish' }
}

// Whether the copy's path still leads to the folder the journal recorded,
// with no link on the way.
function routeHolds(
  root: PathValue,
  scope: SkillScope,
  route: RemovalJournal['route'],
): boolean {
  try {
    checkSkillRoute(root, scope, route)

    return true
  } catch {
    return false
  }
}

// Whether path still holds the recorded tree. A link or another entry Atlas
// does not copy, added after the interruption, is a change too.
function unchangedTree(
  path: string,
  tree: RemovalJournal['transaction']['previous'],
): boolean {
  try {
    return matchesTree(path, tree)
  } catch {
    return false
  }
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
    loading?: ReadonlySet<string>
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
  const step = removalStep(root, scope, entry, reading, options.loading)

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

  if (step.action === 'disown') {
    removeJournal(root, entry)

    if (emptyFolder(staging)) rmdirSync(staging)

    return step
  }

  if (step.action === 'keep') {
    keepCopy(root, scope, entry, step.unmark)

    return step
  }

  if (step.action === 'drop') {
    removeJournal(root, entry)

    return step
  }

  // A copy that recovery deletes and Atlas has not moved yet goes into the
  // staging folder first. Once the copy moved, anything at its path stays.
  if (!step.leaves && !stat(backup) && stat(route.destination)) {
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

  if (step.action === 'disown')
    return discardMessage(
      `the record of an interrupted removal of skill copy at ${copy} because its staging folder is not the one this machine created, as in a copied project or profile`,
      { staging, advice: step.advice },
      dryRun,
    )

  if (step.action === 'keep') {
    const kept = `${dryRun ? 'Would keep' : 'Kept'} skill copy at ${copy} from an interrupted removal because ${step.reason}.`

    const unmarked = step.unmark
      ? ` ${dryRun ? 'Would remove' : 'Removed'} the ${marker} file that Atlas added to it.`
      : ''

    return `${kept}${unmarked}${step.advice ?? ''}`
  }

  if (step.action === 'drop')
    return `${dryRun ? 'Would drop' : 'Dropped'} the record of an interrupted removal of skill copy at ${copy} because its staging folder is gone. ${dryRun ? 'Would leave' : 'Left'} the folder at that path as it is.`

  const finished = `${dryRun ? 'Would finish' : 'Finished'} interrupted removal of skill copy at ${copy}.`

  return step.leaves
    ? `${finished} ${dryRun ? 'Would leave' : 'Left'} what now sits at that path as it is.`
    : finished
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
