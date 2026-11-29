import { readdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { portablePath, stat, fileIdentity } from '../files/index.ts'
import { maxFiles, maxBytes, statePath } from './state/index.ts'

type TreeEntry = {
  path: string
  identity: string
  mode: number
  digest?: string
}

export type Tree = TreeEntry[]

export function snapshot(path: string): Tree {
  const entries: Tree = []
  let bytes = 0
  let files = 0

  function visit(file: string, relative: string) {
    const info = stat(file)

    if (!info || (!info.isDirectory() && (!info.isFile() || info.nlink > 1))) {
      throw new Error(
        `${portablePath(file)} is a link, a hard-linked file or another entry that Atlas does not publish or remove in a skill copy. Replace it with a standalone file or folder, or move the copy aside, then rerun the command.`,
      )
    }

    const entry: TreeEntry = {
      path: relative,
      identity: fileIdentity(file)!,
      mode: info.mode,
    }

    entries.push(entry)

    if (
      info.isFile() &&
      (++files > maxFiles + 1 || (bytes += info.size) > maxBytes + 4096)
    ) {
      throw new Error(
        `Unexpected size of skill transaction at ${portablePath(path)}. Inspect it before running Atlas.`,
      )
    }

    if (info.isDirectory()) {
      for (const name of readdirSync(file).sort())
        visit(join(file, name), relative ? `${relative}/${name}` : name)
    } else {
      entry.digest = createHash('sha256')
        .update(readFileSync(file))
        .digest('hex')
    }
  }

  visit(path, '')

  return entries
}

// How the entries at path compare with a recorded tree, by place and file
// content. Identities do not count, so a copy of the folder, as in a copied
// project, still matches. Both full and part need at least one recorded
// file. full means every recorded entry is there and nothing else. part
// means every entry there is recorded, as an interrupted removal can leave
// it. none covers anything else, such as an empty folder, an entry the
// tree does not record or a link.
export function treeContent(
  path: string,
  tree: Tree | undefined,
): 'full' | 'part' | 'none' {
  if (tree === undefined) return 'none'

  let found: Tree

  try {
    found = snapshot(path)
  } catch {
    return 'none'
  }

  const recorded = (entry: TreeEntry) =>
    tree.some(
      (each) => each.path === entry.path && each.digest === entry.digest,
    )

  // A folder without one recorded file holds nothing of the copy, also when
  // the journal recorded only the root.
  if (!found.every(recorded)) return 'none'
  if (!found.some((entry) => entry.digest !== undefined)) return 'none'

  return found.length === tree.length ? 'full' : 'part'
}

export function matchesTree(path: string, tree: Tree | undefined): boolean {
  return (
    tree !== undefined &&
    fileIdentity(path) === tree[0]?.identity &&
    JSON.stringify(snapshot(path)) === JSON.stringify(tree)
  )
}

// The recorded entries still present at path. Cleanup removes entries in
// reverse order, so an interrupted cleanup leaves part of the tree behind.
export function remainingTree(path: string, tree: Tree): Tree {
  return tree.filter((entry) => stat(join(path, entry.path)) !== undefined)
}

// Whether path holds only recorded entries, each unchanged. An added entry or
// a changed one fails the match and stays for manual recovery.
export function matchesRemainingTree(
  path: string,
  tree: Tree | undefined,
): boolean {
  const remaining = tree === undefined ? [] : remainingTree(path, tree)

  return remaining.length > 0 && matchesTree(path, remaining)
}

export function validTree(tree: unknown): tree is Tree {
  return (
    Array.isArray(tree) &&
    tree.length > 0 &&
    tree.every(
      (entry, index) =>
        entry &&
        (index === 0 ? entry.path === '' : statePath(entry.path)) &&
        typeof entry.identity === 'string' &&
        Number.isInteger(entry.mode) &&
        (entry.digest === undefined || /^[a-f0-9]{64}$/.test(entry.digest)),
    )
  )
}

// afterRemove lets tests interrupt cleanup between two removals.
export function removeTree(
  path: string,
  tree: Tree,
  afterRemove?: (file: string) => void,
): void {
  // Remove only entries listed in the record. A concurrent addition prevents
  // rmdir from succeeding and remains available for manual recovery.
  for (const entry of [...tree].reverse()) {
    const file = join(path, entry.path)
    const info = stat(file)

    if (
      fileIdentity(file) !== entry.identity ||
      info?.mode !== entry.mode ||
      (entry.digest !== undefined &&
        (info.nlink !== 1 ||
          createHash('sha256').update(readFileSync(file)).digest('hex') !==
            entry.digest))
    )
      throw new Error(
        `Skill transaction entry ${portablePath(file)} changed. Inspect it for manual recovery.`,
      )
    if (entry.digest === undefined) rmdirSync(file)
    else rmSync(file)

    afterRemove?.(file)
  }
}
