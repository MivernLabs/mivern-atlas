import { dirname, join, posix } from 'node:path'
import { mkdirSync, readFileSync, renameSync, rmdirSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import {
  portablePath,
  stat,
  fileIdentity,
  retryRename,
  type RenameOptions,
} from '../../files/index.ts'
import {
  type Journal,
  writeJournal,
  type Tree,
  snapshot,
  readCopyTree,
  removeTree,
} from '../transactions/index.ts'
import { marker } from '../resources.ts'

// An update of a copy Atlas adopted keeps the user's folder. Atlas stages
// the new files, records the staged tree and the folder's tree, then moves
// each new file into the folder, deletes the old files the new version drops
// and moves the marker last. It replaces or deletes only a file whose
// identity and content still match the recorded tree, which the update
// verified against the old pin. It also deletes generated caches that the
// journal never recorded. Recovery finishes an update that moved any
// file and discards one that moved none. Before it deletes each entry the new
// version drops, the update records that entry's place in the deletion order
// in the journal. Recovery stops when a file of the update was deleted after
// the interruption, and only discards the staged files when the user moved
// the copy aside.
export type InPlaceJournal = Journal & { route: { destination: string } }

export type InPlaceState = 'untouched' | 'resume' | 'done'

type Entry = Tree[number]

// The new version must not turn a file of the old one into a folder, or a
// folder into a file, because the move could not keep both. It must not
// rename an entry to a name that the disk treats as the old one, such as
// zeta.md to Zeta.md on a case-insensitive disk, because the new file would
// land on the old one. Atlas checks both before it moves anything.
export function checkInPlace(destination: string, previous: Tree, next: Tree) {
  checkEntryKinds(
    destination,
    previous,
    new Map(next.map((entry) => [entry.path, isFile(entry)])),
  )
}

export function checkAdoptedUpdate(
  destination: string,
  previous: Tree,
  resources: readonly string[],
): void {
  const kinds = new Map<string, boolean>([['', false]])

  for (const path of resources) {
    kinds.set(path, true)

    for (
      let parent = posix.dirname(path);
      parent !== '.';
      parent = posix.dirname(parent)
    )
      kinds.set(parent, false)
  }

  checkEntryKinds(destination, previous, kinds)
}

function checkEntryKinds(
  destination: string,
  previous: Tree,
  next: ReadonlyMap<string, boolean>,
): void {
  const kinds = new Map(previous.map((entry) => [entry.path, isFile(entry)]))

  for (const [path, file] of next) {
    const kind = kinds.get(path)

    if (kind !== undefined && kind !== file)
      throw new Error(
        `The new version of the skill at ${portablePath(destination)} turns ${path} into a ${file ? 'file' : 'folder'}. Move the adopted copy aside, then rerun the command.`,
      )
  }

  for (const path of next.keys()) {
    if (kinds.has(path)) continue

    const identity = fileIdentity(join(destination, path))

    if (identity === undefined) continue

    const alias = previous.find((old) => old.identity === identity)

    throw new Error(
      `The new version of the skill at ${portablePath(destination)} renames ${alias?.path ?? 'an entry'} to ${path}, and this disk treats both names as the same entry. Atlas changed nothing. Move the adopted copy aside, then rerun the command.`,
    )
  }
}

// Classifies what an interrupted in-place update left, or throws when the
// folder or the staged files hold anything the journal does not describe.
export function inPlaceState(
  entry: InPlaceJournal,
  staged: string,
  {
    unexpected,
    fail,
  }: { unexpected: string[]; fail: (paths: readonly string[]) => Error },
): InPlaceState {
  const { previous, publication, cleaning } = entry.transaction
  const destination = entry.route.destination
  const old = byPath(previous!)
  const next = byPath(publication!.tree)
  const waiting = stat(staged) ? snapshot(staged) : []

  if (
    waiting.length > 0 &&
    waiting[0]!.identity !== publication!.tree[0]!.identity
  )
    throw fail(unexpected.concat(staged))

  const changes = [...unexpected]

  for (const found of waiting.slice(1)) {
    const expected = next.get(found.path)

    if (
      !expected ||
      isFile(found) !== isFile(expected) ||
      (isFile(found) && !sameEntry(found, expected))
    )
      changes.push(join(staged, found.path))
  }

  if (changes.length > 0) throw fail(changes)

  // The user moved the copy aside, with any files the update moved into it.
  // The staged files are Atlas's, so recovery only discards them.
  if (fileIdentity(destination) !== previous![0]!.identity) return 'untouched'

  // Cleanup starts after the update moved every file, or before it moved
  // any, and the marker moves last, so the marker tells which. Cleanup
  // touches only the staging folder, so the copy's other files do not matter.
  if (cleaning)
    return matches(join(destination, marker), next.get(marker)!)
      ? 'done'
      : 'untouched'

  if (!stat(destination)?.isDirectory()) throw fail([destination])

  const { files: live, caches } = readCopyTree(destination, [
    previous!,
    publication!.tree,
  ])

  const present = live.slice(1)
  const presentByPath = byPath(present)

  // A file that matches neither version, or an entry of neither, is the
  // user's change after the interruption. Atlas keeps it and names it.
  for (const found of present) {
    const known = [old.get(found.path), next.get(found.path)]

    if (isFile(found)) {
      if (!known.some((entry) => entry && sameEntry(found, entry)))
        throw changedDuringUpdate(entry, found.path, known.some(Boolean))
    } else if (known.every((entry) => entry === undefined || isFile(entry)))
      throw changedDuringUpdate(entry, found.path, known.some(Boolean))
  }

  const moved = (entry: Entry) =>
    present.some(
      (found) => found.path === entry.path && sameEntry(found, entry),
    )

  const staying = (entry: Entry) =>
    waiting.some(
      (found) => found.path === entry.path && sameEntry(found, entry),
    )

  const files = publication!.tree.slice(1).filter(isFile)

  // A rename replaces an old file with its new version in one step, and the
  // update never removes a folder that the new version keeps. So an entry of
  // both versions that is missing, or a new file in neither place, was
  // deleted after the interruption. Atlas does not put it back.
  for (const wanted of publication!.tree.slice(1)) {
    const missing = old.has(wanted.path)
      ? !presentByPath.has(wanted.path)
      : isFile(wanted) && !moved(wanted) && !staying(wanted)

    if (missing) throw deletedDuringUpdate(entry, wanted.path)
  }

  // The update deletes the entries the new version drops after it moved
  // every new file, in the reverse order of the recorded tree. Before each
  // deletion it records that entry's place in this order in the journal. So
  // only entries up to the recorded one can be missing. Any later missing
  // entry was deleted after the interruption. A finished update would keep
  // the deletion, and sync would then restore the locked version with it.
  const reached = entry.transaction.deleting ?? -1

  const deleted = dropping(previous!, next).find(
    (dropped, index) => index > reached && !presentByPath.has(dropped.path),
  )

  if (deleted) throw deletedDuringUpdate(entry, deleted.path)

  // Each new file is in exactly one place. A file in neither is lost, so the
  // update stays for manual recovery.
  for (const file of files) {
    if (moved(file) === staying(file))
      throw fail([join(staged, file.path), join(destination, file.path)])
  }

  if (
    files.every(staying) &&
    live.length === previous!.length &&
    live.every((found) => {
      const expected = old.get(found.path)

      return expected !== undefined && sameEntry(found, expected)
    })
  )
    return 'untouched'

  const dropped = previous!
    .slice(1)
    .filter((entry) => !next.has(entry.path))
    .some((entry) => presentByPath.has(entry.path))

  return files.every(moved) && !dropped && caches.length === 0
    ? 'done'
    : 'resume'
}

function changedDuringUpdate(
  entry: InPlaceJournal,
  path: string,
  known: boolean,
): Error {
  const copy = entry.route.destination

  const what = known
    ? 'changed after an interrupted in-place update'
    : 'was added after an interrupted in-place update'

  return new Error(
    `${portablePath(join(copy, path))} ${what} of the skill copy at ${portablePath(copy)}. Atlas keeps it. Move the copy aside to keep it as it is, then rerun the command.`,
  )
}

function deletedDuringUpdate(entry: InPlaceJournal, path: string): Error {
  const copy = entry.route.destination

  return new Error(
    `${portablePath(join(copy, path))} was deleted after an interrupted in-place update of the skill copy at ${portablePath(copy)}. Atlas does not put it back. Move the copy aside to keep it as it is, then rerun the command.`,
  )
}

export function previewInPlace(entry: InPlaceJournal): {
  before: Tree
  after: Tree
} {
  const { previous, publication } = entry.transaction

  if (!previous || !publication)
    throw new Error(
      `Skill transaction ${portablePath(entry.record)} is missing an in-place update tree.`,
    )

  const after = publication.tree

  const { files, caches } = readCopyTree(entry.route.destination, [
    previous,
    after,
  ])

  return { before: [...files, ...caches], after }
}

// Moves the staged files into the folder from any point the update reached.
export function moveInPlace(
  entry: InPlaceJournal,
  staged: string,
  checkRoute: () => void,
  {
    platform,
    rename = renameSync,
    afterMove,
  }: RenameOptions & { afterMove?: ((file: string) => void) | undefined } = {},
): void {
  const { previous, publication } = entry.transaction
  const destination = entry.route.destination
  const destinationRoot = previous?.[0]
  const stagedRoot = publication?.tree[0]

  if (!previous || !publication || !destinationRoot || !stagedRoot)
    throw new Error(
      `Skill transaction ${portablePath(entry.record)} is missing an in-place update tree.`,
    )

  const old = byPath(previous)
  const next = byPath(publication.tree)

  const changed = (path: string, kind = 'file') =>
    new Error(
      `Skill ${kind} ${portablePath(path)} changed during an in-place update. Inspect ${portablePath(entry.record)} for manual recovery.`,
    )

  const place = (wanted: Entry) => {
    const to = join(destination, wanted.path)
    const from = join(staged, wanted.path)

    if (!isFile(wanted)) {
      if (!stat(to)) mkdirSync(to)

      return
    }

    if (matches(to, wanted)) return

    const replaced = old.get(wanted.path)

    const fromFolder = dirname(from)
    const toFolder = dirname(to)
    const sourceParent = fileIdentity(fromFolder)
    const destinationParent = fileIdentity(toFolder)

    retryRename(
      () => rename(from, to),
      () => {
        checkRoute()

        if (fileIdentity(destination) !== destinationRoot.identity)
          throw changed(destination, 'folder')
        if (fileIdentity(staged) !== stagedRoot.identity)
          throw changed(staged, 'folder')
        if (fileIdentity(toFolder) !== destinationParent)
          throw changed(toFolder, 'folder')
        if (fileIdentity(fromFolder) !== sourceParent)
          throw changed(fromFolder, 'folder')
        if (stat(to) && !(replaced && matches(to, replaced))) throw changed(to)
        if (!matches(from, wanted)) throw changed(from)

        return true
      },
      { platform },
    )

    afterMove?.(to)
  }

  const { caches } = readCopyTree(destination, [previous, publication.tree])
  removeTree(destination, caches)

  for (const wanted of publication.tree.slice(1))
    if (wanted.path !== marker) place(wanted)

  for (const [index, dropped] of dropping(previous, next).entries()) {
    const path = join(destination, dropped.path)

    if (!stat(path)) continue
    if (!matches(path, dropped)) throw changed(path)

    if (entry.transaction.deleting !== index)
      writeJournal(entry, { ...entry.transaction, deleting: index })

    if (isFile(dropped)) rmSync(path)
    else rmdirSync(path)

    afterMove?.(path)
  }

  place(next.get(marker)!)
}

// The entries of the old version that the new one drops, in the order the
// update deletes them: the reverse of the recorded tree, so files go before
// their folders.
function dropping(previous: Tree, next: Map<string, Entry>): Entry[] {
  return [...previous]
    .reverse()
    .filter((entry) => entry.path !== '' && !next.has(entry.path))
}

function byPath(tree: Tree): Map<string, Entry> {
  return new Map(tree.map((entry) => [entry.path, entry]))
}

function isFile(entry: Entry): boolean {
  return entry.digest !== undefined
}

function sameEntry(found: Entry, expected: Entry): boolean {
  return (
    found.identity === expected.identity &&
    found.mode === expected.mode &&
    found.digest === expected.digest
  )
}

// Whether path holds the recorded entry: the same file, unchanged, or the
// same folder.
function matches(path: string, expected: Entry): boolean {
  const info = stat(path)

  if (!info || fileIdentity(path) !== expected.identity) return false
  if (info.mode !== expected.mode) return false
  if (!isFile(expected)) return info.isDirectory()

  return (
    info.isFile() &&
    info.nlink === 1 &&
    createHash('sha256').update(readFileSync(path)).digest('hex') ===
      expected.digest
  )
}
