import { join } from 'node:path'
import { readdirSync } from 'node:fs'
import {
  portablePath,
  stat,
  fileIdentity,
  readBytes,
} from '../../files/index.ts'
import {
  type Tree,
  matchesTree,
  matchesRemainingTree,
  matchCopyTree,
  readCopyTree,
} from '../transaction-tree.ts'
import { marker } from '../resources.ts'
import { markerText, pinnedFiles, verifiedCopy } from '../ownership.ts'
import { inspectRemoval, copiedStaging } from '../removal/index.ts'
import { inPlaceState } from '../install/index.ts'
import { type Recovery } from './recovery.ts'
import { unfinishedStaging } from './unfinished.ts'

// Checks that a recorded transaction left only what its journal describes,
// and reports what recovery must still do. Throws for anything unexpected so
// that it stays for manual recovery.
export function inspectTransaction(entry: Recovery, user: boolean): Recovery {
  const { record, transaction, staging, route } = entry
  const { destination } = route

  const fail = () =>
    new Error(
      `Unexpected or modified content in skill transaction ${portablePath(record)}. Inspect ${portablePath(staging)} and ${portablePath(destination)} for manual recovery.`,
    )

  if (transaction.removal) {
    inspectRemoval(entry)

    return entry
  }

  if (transaction.adoption) {
    if (stat(staging)) throw fail()

    const { tree, source, sha256, revision } = transaction.adoption

    if (matchCopyTree(destination, tree)) return entry
    if (fileIdentity(destination) !== tree[0]?.identity) throw fail()

    const ownership = readBytes(join(destination, marker))
    const pinned = tree.filter((entry) => !entry.cache)

    const actual = readCopyTree(destination, [pinned]).files.filter(
      ({ path }) => path !== marker,
    )

    const written = ownership?.equals(
      Buffer.from(markerText({ source, revision, sha256 })),
    )

    if (!written || JSON.stringify(actual) !== JSON.stringify(pinned))
      throw fail()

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
    if (publication) throw fail()

    return { ...entry, published: false }
  }

  if (transaction.inPlace) return inspectInPlace(entry, fail)

  const published =
    publication !== undefined && matchCopyTree(destination, publication.tree)

  if (
    publication &&
    fileIdentity(destination) === publication.tree[0]?.identity &&
    !published
  )
    throw fail()

  if (!stat(staging)) {
    if (publication && !transaction.cleaning) throw fail()

    return { ...entry, published }
  }

  if (!stat(staging)?.isDirectory() || fileIdentity(staging) !== identity)
    throw fail()

  const staged = join(staging, 'staged')
  const backup = join(staging, 'previous')
  const children = readdirSync(staging)

  // Atlas stopped while it wrote the staged copy, before it recorded the
  // copy's tree, so it moved nothing and discards what it wrote.
  if (publication === undefined) {
    if (children.some((name) => name !== 'staged')) throw fail()
    if (children.includes('staged') && !unfinishedStaging(staged, transaction))
      throw fail()

    return { ...entry, published: false }
  }

  // Cleanup starts after the publication or the restored backup is in place,
  // so an interrupted cleanup may leave part of a recorded tree in staging.
  const leftover = (path: string, tree: Tree | undefined) =>
    transaction.cleaning
      ? matchesRemainingTree(path, tree)
      : matchesTree(path, tree)

  // Restoring a backup needs all of it, so only a published update may leave
  // part of its backup.
  const backupMatches = published
    ? leftover(backup, previous)
    : matchesTree(backup, previous)

  if (children.some((name) => name !== 'staged' && name !== 'previous'))
    throw fail()
  if (
    children.includes('staged') &&
    !leftover(staged, published ? previous : publication?.tree)
  )
    throw fail()
  if (children.includes('previous') && !backupMatches) throw fail()
  if (children.includes('previous') && children.includes('staged') && published)
    throw fail()
  if (
    publication &&
    !transaction.cleaning &&
    (!published
      ? !children.includes('staged')
      : previous && children.length === 0)
  )
    throw fail()

  if (children.includes('previous') && !published) {
    if (stat(destination) || !children.includes('staged')) throw fail()

    return { ...entry, backup, published }
  }

  if (
    !published &&
    children.includes('staged') &&
    previous &&
    !matchCopyTree(destination, previous)
  )
    throw fail()
  if (
    published &&
    !verifiedCopy(destination, publication!.sha256, user, () =>
      pinnedFiles(undefined, publication),
    )
  )
    throw fail()

  return { ...entry, published }
}

// An in-place update keeps the user's folder at the destination and moves
// staged files into it. Its staging folder holds only the staged copy.
function inspectInPlace(entry: Recovery, fail: () => Error): Recovery {
  const { transaction, staging } = entry
  const staged = join(staging, 'staged')

  if (stat(staging)) {
    if (
      !stat(staging)?.isDirectory() ||
      fileIdentity(staging) !== transaction.identity ||
      readdirSync(staging).some((name) => name !== 'staged')
    )
      throw fail()
  }

  const state = inPlaceState(entry, staged, fail)

  return state === 'untouched'
    ? { ...entry, published: false }
    : { ...entry, published: true, resume: state === 'resume' }
}
