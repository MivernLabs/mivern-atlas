import { join } from 'node:path'
import { type CommandScope, type OutputPart } from '../../output/index.ts'
import {
  type PathValue,
  stat,
  fileIdentity,
  tryPhysicalPath,
} from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { checkSkillRoute } from '../routes.ts'
import { type Tree, matchesTree, snapshot } from '../transactions/index.ts'
import { checkObsolete, matchingMarker, pinnedFiles } from '../ownership.ts'
import { matchingCopy } from '../resources.ts'
import { copyPathDeleteAdvice, heldSource } from '../kept-copy.ts'
import { SourceFolders, knownSourceHoldText } from '../source-holders.ts'
import {
  type UnpinnedSource,
  unpinnedSourceAdvice,
} from '../unpinned-sources.ts'
import { droppedStaging } from '../dropped-staging.ts'
import { sourceFolder, locateSource } from '../sources.ts'
import { type RemovalJournal, copiedStaging } from './copy.ts'

// What recovery does with a journaled removal. A journal without a staging
// identity never moved the copy, so recovery only discards it. leaves marks
// a removal that deletes only its staged files and leaves the folder that
// now sits at the copy's path. drop ends a journal whose staging folder is
// gone, which leaves the copy's path as it is.
export type RemovalStep =
  | { action: 'discard' }
  | { action: 'disown'; advice?: OutputPart[] }
  | { action: 'finish'; leaves?: true }
  | { action: 'drop' }
  | {
      action: 'restore-source'
      sources: UnpinnedSource[]
      destinationPresent: boolean
    }
  | { action: 'keep'; reason?: string; unmark: boolean; advice?: OutputPart[] }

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
// A staged source that needs manual restoration keeps its folder and journal.
// A verified source that recovery can put back follows the recorded route.

// loading holds the source folders of the other skills that the scope
// selects or the current command loads. Recovery never deletes a copy that is
// or holds one of them. It uses the same advice as a fresh removal.
export function removalStep(
  root: PathValue,
  command: CommandScope,
  journal: RemovalJournal,
  reading: ReadonlySet<string>,
  loading: SourceFolders = new SourceFolders(),
): RemovalStep {
  const { scope, flags } = command
  const { transaction, staging, route } = journal

  if (transaction.identity === undefined) return { action: 'discard' }

  // The staging folder came with a copy of the project or profile. Recovery
  // drops the journal, removes the folder while it is empty and leaves the
  // copy's path as it is.
  if (copiedStaging(journal))
    return {
      action: 'disown',
      advice: droppedStaging({
        transaction,
        staging,
        destination: route.destination,
      }).advice,
    }

  const present = stat(route.destination) !== undefined

  if (!stat(staging)) return present ? { action: 'drop' } : { action: 'finish' }

  const backup = join(staging, 'previous')
  const backupEntry = stat(backup)
  const moved = backupEntry !== undefined
  const place = moved ? backup : route.destination

  const entry = backupEntry ?? stat(place)

  if (!entry) return { action: 'finish' }

  const user = scope === 'user'
  const home = user ? root : undefined
  const ownership = transaction.ownership!

  // A copy that Atlas moved must hold the entries the journal recorded,
  // because recovery deletes only those. A copy that Atlas has not moved yet
  // passes the checks of a fresh removal instead: the folder is the recorded
  // one and its files match the pin. A file that an editor replaced with the
  // same content is then no change, as for a fresh retirement in the same
  // sync, and recovery records the copy's entries again before it moves it.
  const sameFolder =
    entry.isDirectory() && recordedFolder(place, transaction.previous)

  const whole = moved
    ? unchangedTree(place, transaction.previous)
    : sameFolder &&
      unchangedCopy(place, transaction.previous, ownership, root, user)

  const physical = (path: string) => tryPhysicalPath(path) ?? path
  const routed = routeHolds(root, scope, route)

  const source = sourceFolder(ownership.source, (path) =>
    locateSource(root.written, root, user, path),
  )

  const heldInPlace = heldSource(place, source, loading)

  const heldAtDestination = moved
    ? heldSource(route.destination, source, loading)
    : undefined

  const held = heldAtDestination ?? heldInPlace

  if (moved && !whole && held) {
    // The source may still be needed through the route it had before Atlas
    // moved the copy. A partial backup needs the user's missing files.
    const unpinned = new Map<string, UnpinnedSource>()

    for (const match of [heldAtDestination, heldInPlace]) {
      if (match?.kind !== 'unpinned') continue

      for (const skill of match.sources) {
        unpinned.set(skill.name, skill)
      }
    }

    return {
      action: 'restore-source',
      sources: [...unpinned.values()],
      destinationPresent: present,
    }
  }

  const read = reading.has(physical(route.destination))

  // Atlas never deletes a source folder. A staged copy that holds one goes
  // back to its path, and recovery stops when it cannot. Atlas removes the
  // marker only through the path it recorded, and never from a copy that a
  // host still selected for the skill reads.
  if (held) {
    if (read)
      return {
        action: 'keep',
        reason: 'other selected hosts read it',
        unmark: false,
      }

    let advice: OutputPart[] | undefined

    if (held.kind === 'unpinned') {
      advice = [' ', ...unpinnedSourceAdvice(held.sources, flags)]
    } else if (held.kind === 'selected') {
      advice = [' ', knownSourceHoldText(held.match)]
    }

    return {
      action: 'keep',
      reason: held.kind === 'own' ? held.reason : undefined,
      unmark: routed && matchingMarker(place, ownership, home, ownership),
      advice,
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

  // Atlas moves a copy only through the path it recorded. The user linked
  // the copy or a folder above it elsewhere after the interruption.
  if (!routed) {
    return {
      action: 'keep',
      reason: 'its path now leads through a link',
      unmark: false,
      advice: entry.isSymbolicLink()
        ? copyPathDeleteAdvice(root, scope, route.destination)
        : undefined,
    }
  }

  const advice = copyPathDeleteAdvice(root, scope, route.destination)

  if (!whole) {
    return {
      action: 'keep',
      reason: 'it changed after the removal was interrupted',
      unmark: false,
      advice,
    }
  }

  if (
    !checkObsolete(place, { ...ownership, tree: transaction.previous }, home, {
      ...ownership,
      root,
    })
  ) {
    return {
      action: 'keep',
      reason: 'Atlas could not verify its ownership',
      unmark: false,
      advice,
    }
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

function recordedFolder(path: string, tree: Tree | undefined): boolean {
  const identity = tree?.[0]?.identity

  try {
    return identity !== undefined && fileIdentity(path) === identity
  } catch {
    return false
  }
}

// Whether the recorded folder still holds the files of the pin.
// A link, a hard-linked file or another entry Atlas does not copy, added
// after the interruption, is a change, as is a folder Atlas cannot read.
// The snapshot applies the rules that recovery's own snapshot of the copy
// applies before the move, so a copy that passes here can be recorded.
function unchangedCopy(
  path: string,
  tree: RemovalJournal['transaction']['previous'],
  pin: NonNullable<RemovalJournal['transaction']['ownership']>,
  root: PathValue,
  user: boolean,
): boolean {
  try {
    const caches = matchingCopy(path, pin.sha256, 'installed', user, () =>
      pinnedFiles(root, { ...pin, tree }),
    )

    return caches !== undefined && snapshot(path, caches).length > 0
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
