import { join } from 'node:path'
import { readdirSync } from 'node:fs'
import { type CommandScope } from '../../output/index.ts'
import { stat, fileIdentity, readBytes } from '../../files/index.ts'
import {
  type TransactionEntry,
  changedTreeEntries,
  copyTreeChanges,
  stagingTreeChanges,
  matchCopyTree,
  readCopyTree,
  unexpectedTransactionContent,
} from '../transactions/index.ts'
import { marker } from '../resources.ts'
import { markerText, pinnedFiles, verifiedCopy } from '../ownership.ts'
import { inspectRemoval, copiedStaging } from '../removal/index.ts'
import { inPlaceState } from '../install/index.ts'
import { type Recovery } from './recovery.ts'
import { unfinishedStagingChanges } from './unfinished.ts'

// Checks that a recorded transaction left only what its journal describes,
// and reports what recovery must still do. Throws for anything unexpected so
// that it stays for manual recovery.
export function inspectTransaction(
  entry: Recovery,
  { scope, flags }: CommandScope,
): Recovery {
  const { transaction, staging, route } = entry
  const { destination } = route

  const fail = (paths: readonly TransactionEntry[]) =>
    unexpectedTransactionContent(entry, flags, paths)

  if (transaction.removal) {
    inspectRemoval(entry, flags)

    return entry
  }

  if (transaction.adoption) {
    if (stat(staging)) throw fail([staging])

    const { tree, source, sha256, revision } = transaction.adoption

    if (matchCopyTree(destination, tree)) return entry
    if (fileIdentity(destination) !== tree[0]?.identity)
      throw fail([destination])

    const ownership = readBytes(join(destination, marker))
    const pinned = tree.filter((entry) => !entry.cache)

    const actual = readCopyTree(destination, [pinned]).files.filter(
      ({ path }) => path !== marker,
    )

    const written = ownership?.equals(
      Buffer.from(markerText({ source, revision, sha256 })),
    )

    const changes = changedTreeEntries(destination, actual, pinned)

    if (!written) {
      const path = join(destination, marker)
      changes.push(stat(path) === undefined ? { missing: path } : path)
    }

    if (changes.length > 0) throw fail(changes)

    return { ...entry, adopted: true }
  }

  // A copied project or profile carries the journal with a copy of its
  // staging folder. Nothing in that folder is Atlas's own on this machine, so
  // recovery drops the journal and leaves the copy's path as it is, as it
  // does for a copied removal journal.
  if (copiedStaging(entry)) return { ...entry, published: false, copied: true }

  const { publication, previous, identity } = transaction

  // The journal was saved before Atlas recorded its new staging folder, so
  // nothing was published. Atlas wrote nothing into the folder, and recovery
  // removes it only while it is empty. Atlas cannot show that it created
  // that folder, so inspection never reads it, and a path Atlas cannot read
  // does not stop recovery.
  if (identity === undefined) {
    if (publication) throw fail([staging])

    return { ...entry, published: false }
  }

  if (transaction.inPlace) return inspectInPlace(entry, fail)

  const publishedChanges = copyTreeChanges(destination, publication?.tree)

  if (publishedChanges?.length) throw fail(publishedChanges)

  const published = publication !== undefined && publishedChanges !== undefined

  if (!stat(staging)) {
    if (publication && !transaction.cleaning) throw fail([{ missing: staging }])

    return { ...entry, published }
  }

  if (!stat(staging)?.isDirectory() || fileIdentity(staging) !== identity)
    throw fail([staging])

  const staged = join(staging, 'staged')
  const backup = join(staging, 'previous')
  const children = readdirSync(staging).sort()

  // Atlas stopped while it wrote the staged copy, before it recorded the
  // copy's tree, so it moved nothing and discards what it wrote.
  if (publication === undefined) {
    const changes = children
      .filter((name) => name !== 'staged')
      .map((name) => join(staging, name))

    const unexpected = children.includes('staged')
      ? changes.concat(unfinishedStagingChanges(staged, transaction))
      : changes

    if (unexpected.length > 0) throw fail(unexpected)

    return { ...entry, published: false }
  }

  // Cleanup starts after the publication or the restored backup is in place,
  // so an interrupted cleanup may leave part of a recorded tree in staging.
  const changes = children
    .filter((name) => name !== 'staged' && name !== 'previous')
    .map((name) => join(staging, name))

  const stagedExists = children.includes('staged')
  const backupExists = children.includes('previous')

  const stagedChanges = stagedExists
    ? stagingTreeChanges(
        staged,
        published ? previous : publication.tree,
        transaction.cleaning,
      )
    : []

  // Restoring a backup needs all of it, so only a published update may leave
  // part of its backup.
  const backupChanges = backupExists
    ? stagingTreeChanges(backup, previous, published && transaction.cleaning)
    : []

  const unexpected = [...changes, ...stagedChanges, ...backupChanges]

  if (unexpected.length > 0) throw fail(unexpected)
  if (backupExists && stagedExists && published) throw fail([backup, staged])
  if (
    publication &&
    !transaction.cleaning &&
    (!published ? !stagedExists : previous && children.length === 0)
  )
    throw fail([{ missing: published ? backup : staged }])

  if (backupExists && !published) {
    if (stat(destination)) throw fail([destination])
    if (!stagedExists) throw fail([{ missing: staged }])

    return { ...entry, backup, published }
  }

  if (!published && stagedExists && previous) {
    const previousChanges = copyTreeChanges(destination, previous)

    if (previousChanges === undefined || previousChanges.length > 0)
      throw fail(previousChanges ?? [destination])
  }

  if (
    published &&
    !verifiedCopy(destination, publication.sha256, scope === 'user', () =>
      pinnedFiles(undefined, publication),
    )
  )
    throw fail([destination])

  return { ...entry, published }
}

// An in-place update keeps the user's folder at the destination and moves
// staged files into it. Its staging folder holds only the staged copy.
function inspectInPlace(
  entry: Recovery,
  fail: (paths: readonly string[]) => Error,
): Recovery {
  const { transaction, staging } = entry
  const staged = join(staging, 'staged')
  let unexpected: string[] = []

  if (stat(staging)) {
    if (
      !stat(staging)?.isDirectory() ||
      fileIdentity(staging) !== transaction.identity
    )
      throw fail([staging])

    unexpected = readdirSync(staging)
      .sort()
      .filter((name) => name !== 'staged')
      .map((name) => join(staging, name))
  }

  const state = inPlaceState(entry, staged, { unexpected, fail })

  return state === 'untouched'
    ? { ...entry, published: false }
    : { ...entry, published: true, resume: state === 'resume' }
}
