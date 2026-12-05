import { join, relative } from 'node:path'
import {
  fileChange,
  portablePath,
  readBytes,
  stat,
  type FileChange,
} from '../../files/index.ts'
import { sha256 } from '../../guidance/index.ts'
import { copyFiles } from '../recovery/index.ts'
import { marker } from '../resources.ts'
import { type SkillFile } from '../state/index.ts'
import { type Tree } from '../transactions/index.ts'

type CopyFiles = Map<string, { digest?: string; bytes?: Uint8Array }>

export function installedFiles(
  directory: string,
  next: CopyFiles | undefined,
): CopyFiles {
  const files: CopyFiles = new Map()

  if (!next) return files

  for (const path of copyFiles(directory)) {
    const name = portablePath(relative(directory, path))
    // A file dropped by the new version only needs an existence check.
    const wanted = next.get(name)?.bytes

    const bytes =
      wanted && stat(path)?.size === wanted.length ? readBytes(path) : undefined

    files.set(name, bytes ? { digest: sha256(bytes) } : {})
  }

  return files
}

export function publishedFiles(
  files: readonly SkillFile[],
  ownership: string,
): CopyFiles {
  const resources = [...files, { path: marker, bytes: Buffer.from(ownership) }]

  return new Map(
    resources.map(({ path, bytes }) => [
      path,
      { bytes, digest: sha256(bytes) },
    ]),
  )
}

export function journalFiles(tree: Tree): CopyFiles {
  const files: CopyFiles = new Map()

  for (const { path, digest } of tree) {
    if (digest !== undefined) files.set(path, { digest })
  }

  return files
}

export function copyChanges(
  destination: string,
  before: CopyFiles,
  after: CopyFiles,
): FileChange[] {
  const changes: FileChange[] = []

  for (const name of before.keys()) {
    if (!after.has(name))
      changes.push({ path: join(destination, name), action: 'delete' })
  }

  for (const [name, file] of after) {
    const path = join(destination, name)
    const previous = before.get(name)

    if (previous) {
      if (previous.digest !== file.digest)
        changes.push({ path, action: 'change' })
    } else {
      changes.push(
        file.bytes
          ? fileChange(path, undefined, file.bytes)
          : { path, action: 'create' },
      )
    }
  }

  return changes
}
