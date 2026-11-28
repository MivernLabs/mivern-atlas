import { join } from 'node:path'
import { mkdirSync, readFileSync, renameSync, rmdirSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { portablePath, stat, fileIdentity } from '../files/index.ts'
import { type Tree, snapshot, matchesTree } from './transaction-tree.ts'
import { marker } from './resources.ts'
import { type Journal } from './transactions.ts'

// An update of a copy Atlas adopted keeps the user's folder. Atlas stages
// the new files, records the staged tree and the folder's tree, then moves
// each new file into the folder, deletes the old files the new version drops
// and moves the marker last. It replaces or deletes only a file whose
// identity and content still match the recorded tree, which the update
// verified against the old pin. Recovery finishes an update that moved any
// file and discards one that moved none.
export type InPlaceJournal = Journal & { route: { destination: string } }

export type InPlaceState = 'untouched' | 'resume' | 'done'

type Entry = Tree[number]

// The new version must not turn a file of the old one into a folder, or a
// folder into a file, because the move could not keep both.
export function checkInPlace(destination: string, previous: Tree, next: Tree) {
  const kinds = new Map(previous.map((entry) => [entry.path, isFile(entry)]))

  for (const entry of next) {
    const kind = kinds.get(entry.path)

    if (kind !== undefined && kind !== isFile(entry))
      throw new Error(
        `The new version of the skill at ${portablePath(destination)} turns ${entry.path} into a ${isFile(entry) ? 'file' : 'folder'}. Move the adopted copy aside, then rerun the command.`,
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
  const { previous, publication } = entry.transaction
  const destination = entry.route.destination
  const old = byPath(previous!)
  const next = byPath(publication!.tree)

  if (!stat(destination)?.isDirectory()) throw fail()
  if (fileIdentity(destination) !== previous![0]!.identity) throw fail()

  const present = snapshot(destination).slice(1)
  const waiting = stat(staged) ? snapshot(staged) : []

  if (
    waiting.length > 0 &&
    waiting[0]!.identity !== publication!.tree[0]!.identity
  )
    throw fail()

  for (const found of present) {
    const known = [old.get(found.path), next.get(found.path)]

    if (isFile(found)) {
      if (!known.some((entry) => entry && sameEntry(found, entry))) throw fail()
    } else if (known.every((entry) => entry === undefined || isFile(entry)))
      throw fail()
  }

  for (const found of waiting.slice(1)) {
    const expected = next.get(found.path)

    if (!expected || isFile(found) !== isFile(expected)) throw fail()
    if (isFile(found) && !sameEntry(found, expected)) throw fail()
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

  for (const dropped of [...previous!].reverse()) {
    if (dropped.path === '' || next.has(dropped.path)) continue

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
