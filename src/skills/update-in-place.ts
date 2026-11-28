import { join } from 'node:path'
import { mkdirSync, readFileSync, renameSync, rmdirSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import {
  portablePath,
  stat,
  fileIdentity,
  replaceFile,
} from '../files/index.ts'
import { type Tree, snapshot, matchesTree } from './transaction-tree.ts'
import { marker } from './resources.ts'
import { type Journal } from './transactions.ts'

// An update of a copy Atlas adopted keeps the user's folder. Atlas stages
// the new files, records the staged tree and the folder's tree, then moves
// each new file into the folder, deletes the old files the new version drops
// and moves the marker last. It replaces or deletes only a file whose
// identity and content still match the recorded tree, which the update
// verified against the old pin. Recovery finishes an update that moved any
// file and discards one that moved none. The journal records when the update
// starts to delete the files the new version drops. Recovery stops when a
// file of the update was deleted after the interruption, and only discards the staged files when
// the user moved the copy aside.
export type InPlaceJournal = Journal & { route: { destination: string } }

export type InPlaceState = 'untouched' | 'resume' | 'done'

type Entry = Tree[number]

// The new version must not turn a file of the old one into a folder, or a
// folder into a file, because the move could not keep both. It must not
// rename an entry to a name that the disk treats as the old one, such as
// zeta.md to Zeta.md on a case-insensitive disk, because the new file would
// land on the old one. Atlas checks both before it moves anything.
export function checkInPlace(destination: string, previous: Tree, next: Tree) {
  const kinds = new Map(previous.map((entry) => [entry.path, isFile(entry)]))

  for (const entry of next) {
    const kind = kinds.get(entry.path)

    if (kind !== undefined && kind !== isFile(entry))
      throw new Error(
        `The new version of the skill at ${portablePath(destination)} turns ${entry.path} into a ${isFile(entry) ? 'file' : 'folder'}. Move the adopted copy aside, then rerun the command.`,
      )
  }

  for (const entry of next) {
    if (kinds.has(entry.path)) continue

    const identity = fileIdentity(join(destination, entry.path))

    if (identity === undefined) continue

    const alias = previous.find((old) => old.identity === identity)

    throw new Error(
      `The new version of the skill at ${portablePath(destination)} renames ${alias?.path ?? 'an entry'} to ${entry.path}, and this disk treats both names as the same entry. Atlas changed nothing. Move the adopted copy aside, then rerun the command.`,
    )
  }
}

// Classifies what an interrupted in-place update left, or throws when the
// folder or the staged files hold anything the journal does not describe.
export function inPlaceState(
  entry: InPlaceJournal,
  staged: string,
  fail: () => Error,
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
    throw fail()

  for (const found of waiting.slice(1)) {
    const expected = next.get(found.path)

    if (!expected || isFile(found) !== isFile(expected)) throw fail()
    if (isFile(found) && !sameEntry(found, expected)) throw fail()
  }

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

  if (!stat(destination)?.isDirectory()) throw fail()

  const present = snapshot(destination).slice(1)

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
      ? stat(join(destination, wanted.path)) === undefined
      : isFile(wanted) && !moved(wanted) && !staying(wanted)

    if (missing) throw deletedDuringUpdate(entry, wanted.path)
  }

  // The update records in the journal that it starts to delete the entries
  // the new version drops, after it moved every new file, and deletes them
  // in the reverse order of the recorded tree. So before that record every
  // dropped entry must be there, and after it the missing ones must be the
  // first ones in that order. Any other missing entry was deleted after the
  // interruption. A finished update would keep the deletion, and sync would
  // then restore the locked version with it.
  const dropping = [...previous!]
    .reverse()
    .filter((entry) => entry.path !== '' && !next.has(entry.path))

  const deleting = entry.transaction.deleting === true
  const gone = dropping.map((entry) => !stat(join(destination, entry.path)))
  const first = gone.indexOf(false)
  const done = !deleting ? 0 : first === -1 ? gone.length : first
  const deleted = gone.findIndex((missing, index) => missing && index >= done)

  if (deleted !== -1) throw deletedDuringUpdate(entry, dropping[deleted]!.path)

  // Each new file is in exactly one place. A file in neither is lost, so the
  // update stays for manual recovery.
  for (const file of files) if (moved(file) === staying(file)) throw fail()

  if (files.every(staying) && matchesTree(destination, previous))
    return 'untouched'

  const dropped = previous!
    .slice(1)
    .filter((entry) => !next.has(entry.path))
    .some((entry) => stat(join(destination, entry.path)) !== undefined)

  return files.every(moved) && !dropped ? 'done' : 'resume'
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

// Moves the staged files into the folder from any point the update reached.
export function moveInPlace(
  entry: InPlaceJournal,
  staged: string,
  afterMove?: (file: string) => void,
): void {
  const { previous, publication } = entry.transaction
  const destination = entry.route.destination
  const old = byPath(previous!)
  const next = byPath(publication!.tree)

  const changed = (path: string) =>
    new Error(
      `Skill file ${portablePath(path)} changed during an in-place update. Inspect ${portablePath(entry.record)} for manual recovery.`,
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

    if (stat(to) && !(replaced && matches(to, replaced))) throw changed(to)
    if (!matches(from, wanted)) throw changed(from)

    renameSync(from, to)
    afterMove?.(to)
  }

  for (const wanted of publication!.tree.slice(1))
    if (wanted.path !== marker) place(wanted)

  const dropping = [...previous!]
    .reverse()
    .filter((dropped) => dropped.path !== '' && !next.has(dropped.path))

  if (dropping.length > 0 && !entry.transaction.deleting) {
    entry.transaction.deleting = true
    replaceFile(entry.record, JSON.stringify(entry.transaction) + '\n')
  }

  for (const dropped of dropping) {
    const path = join(destination, dropped.path)

    if (!stat(path)) continue
    if (!matches(path, dropped)) throw changed(path)

    if (isFile(dropped)) rmSync(path)
    else rmdirSync(path)

    afterMove?.(path)
  }

  place(next.get(marker)!)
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
