import { join } from 'node:path'
import { readdirSync } from 'node:fs'
import { portablePath, stat, fileIdentity, readBytes } from '../files/index.ts'
import {
  type Tree,
  matchesTree,
  matchesRemainingTree,
  snapshot,
} from './transaction-tree.ts'
import { marker } from './resources.ts'
import { markerText, verifiedCopy } from './ownership.ts'
import { type Recovery } from './recovery.ts'
import { inspectRemoval, emptyFolder } from './remove-copy.ts'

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

    if (matchesTree(destination, tree)) return entry
    if (fileIdentity(destination) !== tree[0]?.identity) throw fail()

    const ownership = readBytes(join(destination, marker))
    const actual = snapshot(destination).filter(({ path }) => path !== marker)

    // Atlas 0.2.0 wrote the adoption marker without its origin field.
    const written = [true, false].some((adopted) =>
      ownership?.equals(
        Buffer.from(markerText({ source, revision, sha256, adopted })),
      ),
    )

    if (!written || JSON.stringify(actual) !== JSON.stringify(tree))
      throw fail()

    return { ...entry, adopted: true }
  }

  const { publication, previous, identity } = transaction

  const published =
    publication !== undefined && matchesTree(destination, publication.tree)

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

  // The journal was saved before Atlas recorded its new staging folder, so
  // nothing was published and the folder is still empty.
  if (identity === undefined) {
    if (publication || !emptyFolder(staging)) throw fail()

    return { ...entry, published: false }
  }

  if (!stat(staging)?.isDirectory() || fileIdentity(staging) !== identity)
    throw fail()

  const staged = join(staging, 'staged')
  const backup = join(staging, 'previous')
  const children = readdirSync(staging)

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
    !matchesTree(destination, previous)
  )
    throw fail()
  if (published && !verifiedCopy(destination, publication.sha256, user))
    throw fail()

  return { ...entry, published }
}
