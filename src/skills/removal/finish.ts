import { join } from 'node:path'
import { rmSync } from 'node:fs'
import { type CommandScope } from '../../output/index.ts'
import {
  type PathValue,
  type RenameOptions,
  fileIdentity,
  stat,
} from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { checkSkillRoute } from '../routes.ts'
import {
  checkJournal,
  writeJournal,
  forgetCopiedStaging,
  removeJournal,
  type Tree,
  matchesTree,
  remainingTree,
  removeTree,
  snapshot,
  unexpectedTransactionContent,
} from '../transactions/index.ts'
import { matchingMarker, pinnedFiles } from '../ownership.ts'
import { type Readers } from '../readers.ts'
import { type SourceFolders } from '../source-holders.ts'
import { marker, matchingCopy } from '../resources.ts'
import { removableStaging } from '../unproven-staging.ts'
import { moveStagingEntry, removeStagingFolder } from '../staging-cleanup.ts'
import { type RemovalStep, removalStep } from './step.ts'
import { type RemovalJournal, inspectRemoval } from './copy.ts'

// Finishes a journaled removal from any step it reached, or puts a copy that
// recovery keeps back in place. planned is the step recovery planned to take.
// readers gives the folders that hosts still selected for the skill read,
// which Atlas reads again right before it deletes anything.
export function applyRemoval(
  root: PathValue,
  command: CommandScope,
  entry: RemovalJournal,
  options: {
    readers: Readers
    loading?: SourceFolders
    planned?: RemovalStep
    afterRemove?: (file: string) => void
    move?: RenameOptions
  },
): RemovalStep {
  const { scope, flags } = command

  checkJournal(root, scope, entry)
  inspectRemoval(entry, flags)

  const { transaction, staging, route } = entry
  let tree = transaction.previous!
  const backup = join(staging, 'previous')
  const reading = options.readers(transaction.name)
  const step = removalStep(root, command, entry, reading, options.loading)

  if (options.planned && options.planned.action !== step.action) {
    const paths = [staging, route.destination].map((path) =>
      stat(path) === undefined ? { missing: path } : path,
    )

    throw unexpectedTransactionContent(entry, flags, paths)
  }

  // Without a staging identity, Atlas cannot show that it created the folder
  // at the staging path. rmdir removes only an empty folder, so Atlas removes
  // it while it is empty and leaves anything else there.
  if (step.action === 'discard' || step.action === 'disown') {
    let journal = entry

    if (removableStaging(staging)) {
      if (step.action === 'disown') {
        journal = { ...entry, ...forgetCopiedStaging(root, scope, entry) }
      }

      removeStagingFolder(staging, flags)
    }

    removeJournal(root, scope, journal)

    return step
  }

  if (step.action === 'keep') {
    keepCopy(root, command, entry, step.unmark, options)

    return step
  }

  if (step.action === 'restore-source') return step

  if (step.action === 'drop') {
    removeJournal(root, scope, entry)

    return step
  }

  // A copy that recovery deletes and Atlas has not moved yet goes into the
  // staging folder first. Once the copy moved, anything at its path stays.
  // removalStep checked such a copy as a fresh removal does, by its folder
  // and its content. A file that an editor replaced since the journal was
  // written has another identity, so Atlas records the copy's entries again
  // before it moves the copy, and deletes only those.
  if (!step.leaves && !stat(backup) && stat(route.destination)) {
    checkSkillRoute(root, scope, route)
    tree = recordTree(root, scope, entry)

    moveStagingEntry(
      {
        from: route.destination,
        to: backup,
        stagingEntry: backup,
        flags,
        check: () => {
          checkJournal(root, scope, entry)
          checkSkillRoute(root, scope, route)
          inspectRemoval(entry, flags)

          const latest = removalStep(
            root,
            command,
            entry,
            options.readers(transaction.name),
            options.loading,
          )

          if (
            latest.action !== 'finish' ||
            latest.leaves ||
            fileIdentity(staging) !== transaction.identity ||
            !matchesTree(route.destination, tree)
          )
            throw unexpectedTransactionContent(entry, flags, [
              route.destination,
            ])
        },
      },
      options.move,
    )
  }

  if (stat(backup)) {
    removeTree(backup, remainingTree(backup, tree), {
      flags,
      afterRemove: options.afterRemove,
    })
  }

  if (stat(staging)) removeStagingFolder(staging, flags)

  removeJournal(root, scope, entry)

  return step
}

// The copy's entries as the journal records them before the move. The
// journal changes when entries differ, including when a cache appears or disappears.
function recordTree(
  root: PathValue,
  scope: SkillScope,
  entry: RemovalJournal,
): Tree {
  const { transaction, route } = entry
  const pin = transaction.ownership!

  const caches = matchingCopy(
    route.destination,
    pin.sha256,
    'installed',
    scope === 'user',
    () => pinnedFiles(root, { ...pin, tree: transaction.previous }),
  )

  const tree = snapshot(route.destination, caches)

  if (JSON.stringify(tree) !== JSON.stringify(transaction.previous)) {
    const record = checkJournal(root, scope, entry)
    writeJournal({ record, transaction }, { ...transaction, previous: tree })
  }

  return tree
}

// Moves a kept copy back if needed, then drops the journal before it touches
// the copy, so an interruption leaves the copy whole with its marker. Atlas
// removes the marker only while its bytes are still the ones Atlas wrote.
function keepCopy(
  root: PathValue,
  command: CommandScope,
  entry: RemovalJournal,
  unmark: boolean,
  {
    readers,
    loading,
    move,
  }: { readers: Readers; loading?: SourceFolders; move?: RenameOptions },
): void {
  const { scope, flags } = command
  const { staging, route, transaction } = entry
  const ownership = transaction.ownership!
  const home = scope === 'user' ? root : undefined
  const backup = join(staging, 'previous')

  if (stat(backup)) {
    moveStagingEntry(
      {
        from: backup,
        to: route.destination,
        stagingEntry: backup,
        flags,
        check: () => {
          if (stat(route.destination))
            throw unexpectedTransactionContent(entry, flags, [
              route.destination,
            ])

          checkJournal(root, scope, entry)
          checkSkillRoute(root, scope, route)
          inspectRemoval(entry, flags)

          const latest = removalStep(
            root,
            command,
            entry,
            readers(transaction.name),
            loading,
          )

          if (
            fileIdentity(staging) !== transaction.identity ||
            latest.action !== 'keep' ||
            latest.unmark !== unmark
          )
            throw unexpectedTransactionContent(entry, flags, [backup])
        },
      },
      move,
    )
  }

  if (stat(staging)) removeStagingFolder(staging, flags)

  removeJournal(root, scope, entry)

  if (unmark && matchingMarker(route.destination, ownership, home, ownership))
    rmSync(join(route.destination, marker))
}
