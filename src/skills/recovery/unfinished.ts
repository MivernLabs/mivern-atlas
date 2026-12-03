import { join } from 'node:path'
import { readdirSync, unlinkSync } from 'node:fs'
import { stat } from '../../files/index.ts'
import { cleanStagingEntry, removeStagingFolder } from '../staging-cleanup.ts'
import { type SkillTransaction } from '../transactions/index.ts'

// An install journal records the files it plans to stage with the staging
// folder's identity. A crash while Atlas writes them leaves part of them,
// possibly cut short, and nothing published. Recovery checks that the staged
// folder holds only planned files and the folders above them, then deletes it.

// Whether staged holds only part of the files the journal planned, as plain
// files and the folders above them. Their content may be cut short.
export function unfinishedStaging(
  staged: string,
  transaction: SkillTransaction,
): boolean {
  const planned = new Set(transaction.files ?? [])

  const folders = new Set(
    [...planned].flatMap((file) =>
      file
        .split('/')
        .slice(0, -1)
        .map((_, index, parts) => parts.slice(0, index + 1).join('/')),
    ),
  )

  const visit = (path: string, relative: string): boolean => {
    const info = stat(path)

    if (info?.isFile()) return info.nlink === 1 && planned.has(relative)
    if (!info?.isDirectory()) return false
    if (relative !== '' && !folders.has(relative)) return false

    return readdirSync(path).every((name) =>
      visit(join(path, name), relative ? `${relative}/${name}` : name),
    )
  }

  return planned.size > 0 && visit(staged, '')
}

// Deletes a staged copy that Atlas stopped writing before it recorded its
// tree. inspectTransaction checked that it holds only planned files and the
// folders above them.
export function removeUnfinished(
  path: string,
  flags: string | undefined,
  afterRemove?: (file: string) => void,
): void {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name)

    if (entry.isDirectory()) removeUnfinished(child, flags, afterRemove)
    else {
      cleanStagingEntry(child, flags, () => unlinkSync(child))
      afterRemove?.(child)
    }
  }

  removeStagingFolder(path, flags)
  afterRemove?.(path)
}
