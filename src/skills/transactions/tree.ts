import {
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmdirSync,
  unlinkSync,
} from 'node:fs'
import { join, posix } from 'node:path'
import { createHash } from 'node:crypto'
import { portablePath, stat, fileIdentity } from '../../files/index.ts'
import { record } from '../../json/index.ts'
import { isPythonBytecode, pythonCacheDirectory } from '../python-cache.ts'
import { maxFiles, maxBytes, statePath } from '../state/index.ts'
import { cleanStagingEntry } from '../staging-cleanup.ts'

type TreeEntry = {
  path: string
  identity: string
  mode: number
  digest?: string
  cache?: true
}

export type Tree = TreeEntry[]

export type TransactionEntry = string | { missing: string }

export function snapshot(path: string, caches?: ReadonlySet<string>): Tree {
  return readTree(path, (relative) => caches?.has(relative) === true)
}

function readTree(
  path: string,
  isCache: (relative: string, isFile: boolean) => boolean,
): Tree {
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

    if (isCache(relative, info.isFile())) entry.cache = true

    entries.push(entry)

    if (
      info.isFile() &&
      !entry.cache &&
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
      entry.digest = fileDigest(file, entry.cache)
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
    found = snapshot(path, recordedCaches(tree))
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
    JSON.stringify(snapshot(path, recordedCaches(tree))) ===
      JSON.stringify(tree)
  )
}

function recordedCaches(tree: Tree): Set<string> {
  return new Set(tree.filter((entry) => entry.cache).map(({ path }) => path))
}

// The live copy can acquire Python caches after Atlas recorded the pin.
// Staged copies use matchesTree and keep its exact identity and content checks.
export function matchCopyTree(path: string, tree: Tree | undefined): boolean {
  return copyTreeChanges(path, tree)?.length === 0
}

// Without a matching folder identity, the journal cannot name changed files.
export function copyTreeChanges(
  path: string,
  tree: Tree | undefined,
): TransactionEntry[] | undefined {
  if (tree === undefined || fileIdentity(path) !== tree[0]?.identity)
    return undefined

  const pinned = tree.filter((entry) => !entry.cache)

  return changedTreeEntries(path, readCopyTree(path, [pinned]).files, pinned)
}

export function readCopyTree(
  path: string,
  pins: readonly Tree[],
): { files: Tree; caches: Tree } {
  const paths = new Set(
    pins.flatMap((tree) => tree.map((entry) => entry.path.toLowerCase())),
  )

  const scripts = new Set(
    pins.flatMap((tree) =>
      tree
        .filter((entry) => entry.digest && entry.path.endsWith('.py'))
        .map((entry) => entry.path),
    ),
  )

  const entries = readTree(
    path,
    (relative, file) =>
      file &&
      !paths.has(relative.toLowerCase()) &&
      isPythonBytecode(relative, (source) => scripts.has(source)),
  )

  const caches = recordedCaches(entries)
  const occupied = new Set<string>()

  for (const entry of entries) {
    if (!entry.cache) occupied.add(posix.dirname(entry.path))
  }

  const scriptDirs = new Set(
    [...scripts].map((script) => posix.dirname(script)),
  )

  for (const entry of entries) {
    if (
      entry.digest === undefined &&
      !paths.has(entry.path.toLowerCase()) &&
      posix.basename(entry.path) === pythonCacheDirectory &&
      scriptDirs.has(posix.dirname(entry.path)) &&
      !occupied.has(entry.path)
    ) {
      caches.add(entry.path)
    }
  }

  return {
    files: entries.filter((entry) => !caches.has(entry.path)),
    caches: entries.filter((entry) => caches.has(entry.path)),
  }
}

// The recorded entries still present at path. Cleanup removes entries in
// reverse order, so an interrupted cleanup leaves part of the tree behind.
export function remainingTree(path: string, tree: Tree): Tree {
  return tree.filter((entry) => stat(join(path, entry.path)) !== undefined)
}

// The paths that differ from the journal. An interrupted cleanup can leave
// only part of the tree, but every remaining entry must still match.
export function stagingTreeChanges(
  path: string,
  tree: Tree | undefined,
  partial = false,
): TransactionEntry[] {
  if (tree === undefined || fileIdentity(path) !== tree[0]?.identity)
    return [path]

  const expected = partial ? remainingTree(path, tree) : tree

  return changedTreeEntries(
    path,
    snapshot(path, recordedCaches(expected)),
    expected,
  )
}

export function changedTreeEntries(
  path: string,
  actual: Tree,
  expected: Tree,
): TransactionEntry[] {
  if (JSON.stringify(actual) === JSON.stringify(expected)) return []

  const recorded = new Map(expected.map((entry) => [entry.path, entry]))
  const changed: TransactionEntry[] = []
  let addedFolder = ''

  // A snapshot visits a folder before its children. Count an added folder once.
  for (const entry of actual) {
    const previous = recorded.get(entry.path)
    recorded.delete(entry.path)

    if (addedFolder && entry.path.startsWith(addedFolder)) continue

    if (previous === undefined && entry.digest === undefined)
      addedFolder = entry.path + '/'

    if (JSON.stringify(entry) !== JSON.stringify(previous))
      changed.push(join(path, entry.path))
  }

  const missingFolders = [...recorded.values()]
    .filter((entry) => entry.digest === undefined)
    .map((entry) => entry.path + '/')

  for (const missing of recorded.keys()) {
    if (missingFolders.some((prefix) => missing.startsWith(prefix))) continue

    changed.push({ missing: join(path, missing) })
  }

  // Entries can match one by one in a different order. That still fails, so
  // name the folder.
  return changed.length === 0 ? [path] : changed
}

export function validTree(tree: unknown): tree is Tree {
  return (
    Array.isArray(tree) &&
    tree.length > 0 &&
    tree.every(
      (entry, index) =>
        record(entry) &&
        (index === 0 ? entry.path === '' : statePath(entry.path)) &&
        typeof entry.identity === 'string' &&
        entry.identity.length > 0 &&
        Number.isInteger(entry.mode) &&
        (entry.cache === undefined || entry.cache === true) &&
        (entry.digest === undefined ||
          (typeof entry.digest === 'string' &&
            /^[a-f0-9]{64}$/.test(entry.digest))),
    )
  )
}

// afterRemove lets tests interrupt cleanup between two removals.
export function removeTree(
  path: string,
  tree: Tree,
  cleanup?: {
    flags: string | undefined
    afterRemove?: ((file: string) => void) | undefined
  },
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
        (info.nlink !== 1 || fileDigest(file, entry.cache) !== entry.digest))
    )
      throw new Error(
        `Skill transaction entry ${portablePath(file)} changed. Inspect it for manual recovery.`,
      )

    const remove = () => {
      if (entry.digest === undefined) rmdirSync(file)
      else unlinkSync(file)
    }

    if (cleanup) cleanStagingEntry(file, cleanup.flags, remove)
    else remove()

    cleanup?.afterRemove?.(file)
  }
}

// Generated files are outside the bundle size limit. Hash them without
// allocating a buffer the size of a cache file.
function fileDigest(file: string, cache: true | undefined): string {
  const hash = createHash('sha256')

  if (!cache) return hash.update(readFileSync(file)).digest('hex')

  const descriptor = openSync(file, 'r')

  try {
    const bytes = Buffer.alloc(64 * 1024)
    let count = readSync(descriptor, bytes)

    while (count > 0) {
      hash.update(bytes.subarray(0, count))
      count = readSync(descriptor, bytes)
    }

    return hash.digest('hex')
  } finally {
    closeSync(descriptor)
  }
}
