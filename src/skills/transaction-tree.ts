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
        `Unexpected entry ${portablePath(file)} in skill transaction. Inspect it before running Atlas.`,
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

export function matchesTree(path: string, tree: Tree | undefined): boolean {
  return (
    tree !== undefined &&
    fileIdentity(path) === tree[0]?.identity &&
    JSON.stringify(snapshot(path)) === JSON.stringify(tree)
  )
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

export function removeTree(path: string, tree: Tree): void {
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
  }
}
