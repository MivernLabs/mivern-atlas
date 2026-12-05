import {
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  readFileSync,
  readlinkSync,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileIdentity } from './file-identity.ts'
import {
  portablePath,
  contains,
  inside,
  isUnresolvable,
  isAccessDenied,
  visibleLink,
  pathValue,
  physicalPath,
  type PathValue,
} from './paths.ts'
import { readLookupMessage, statForRead } from './read-access.ts'
import { type StagedFile, stageFile } from './staged-file.ts'
import { isSkillJournal, isSkillRecoveryRecord } from './skill-state-paths.ts'

export function countLineFeeds(bytes: Uint8Array): number {
  let count = 0

  for (const byte of bytes) {
    if (byte === 10) count++
  }

  return count
}

export function stat(path: string) {
  return lstatSync(path, { throwIfNoEntry: false })
}

// An entry that a reader expected to be a regular file.
export class NotRegularFile extends Error {}

export function readBytes(path: string): Buffer | undefined {
  return readRegularBytes(path, stat(path))
}

export function readRegularBytes(
  path: string,
  entry: ReturnType<typeof stat>,
  label = portablePath(path),
): Buffer | undefined {
  if (!entry) return undefined
  if (!entry.isFile())
    throw new NotRegularFile(`Expected a regular file at ${label}.`)

  return readFileSync(path)
}

export function readOptional(path: string): string | undefined {
  return readBytes(path)?.toString('utf8')
}

export class UnsafeDestination extends Error {}

export function writePath(
  root: string | PathValue,
  path: string,
  user: boolean,
  options: {
    projectLinkError?: ((path: string) => Error) | undefined
    originalLink?: string | undefined
  } = {},
): string {
  if (!user) {
    // Project paths may be spelled from either form of the root, and no link may follow it.
    const base = (
      typeof root === 'string' ? [root] : [root.written, root.resolved]
    ).find((form) => inside(form, path))

    if (base === undefined)
      throw new UnsafeDestination(
        `Project destination ${portablePath(path)} is outside the project.`,
      )

    let current = base

    for (const component of relative(base, path).split(sep)) {
      current = join(current, component)

      if (stat(current)?.isSymbolicLink()) {
        throw (
          options.projectLinkError?.(current) ??
          new UnsafeDestination(
            relative(current, path) === ''
              ? `Project destination ${portablePath(path)} is a symlink. Replace the link before running Atlas.`
              : `Project destination ${portablePath(path)} uses symlink ${portablePath(current)}. Replace the link before running Atlas.`,
          )
        )
      }
    }

    return path
  }

  let leaf
  let destination: string

  try {
    leaf = stat(path)
    destination = physicalPath(path)
  } catch (error) {
    if (!isUnresolvable(error)) throw error

    if (isAccessDenied(error) && !hasVisibleLink(path)) {
      const kind = leaf?.isDirectory() ? 'directory' : 'file'

      throw new UnsafeDestination(readLookupMessage(path, kind), {
        cause: error,
      })
    }

    const link = leaf?.isSymbolicLink()
      ? ` -> ${portablePath(resolve(dirname(path), readlinkSync(path)))}`
      : ''

    throw new UnsafeDestination(
      `Cannot resolve ${portablePath(path)}${link}. Repair the linked destination before running Atlas.`,
      { cause: error },
    )
  }

  const home = typeof root === 'string' ? pathValue(root) : root

  // Both forms must stay in the home: the spelled path and the place it resolves to.
  if (!contains(home, { written: path, resolved: destination })) {
    throw new UnsafeDestination(
      `Refusing to write ${portablePath(path)} -> ${portablePath(destination)} outside the home. Move the destination inside the home or replace the link.`,
    )
  }

  const entry = statForRead(destination)

  if (entry?.isFile() && entry.nlink > 1) {
    const { originalLink } = options

    // During a retry the staged write still holds its own second link.
    if (entry.nlink === 2 && originalLink !== undefined) {
      const identity = fileIdentity(destination)

      if (identity !== undefined && fileIdentity(originalLink) === identity)
        return destination
    }

    throw new UnsafeDestination(
      `Refusing to write ${portablePath(path)}${destination === path ? '' : ` -> ${portablePath(destination)}`} because it has multiple hard links. Replace it with a standalone file.`,
    )
  }

  return destination
}

function hasVisibleLink(path: string): boolean {
  try {
    return visibleLink(path)
  } catch (error) {
    if (!isAccessDenied(error)) throw error

    return false
  }
}

export function replaceFile(
  path: string,
  value: string | Uint8Array,
  beforeRename?: () => void,
  options?: { afterRename: () => void },
): void {
  const staged = stageFile(path, 'replace', undefined)

  publishStaged(staged, value, {
    beforeRename,
    afterPublish: options?.afterRename,
  })
}

export function createFile(
  path: string,
  value: string | Uint8Array,
  link = linkSync,
): boolean {
  const staged = stageFile(path, 'create', undefined, { link })

  return publishStaged(staged, value)
}

// Runs publish and removes the staged folder after it. A cleanup failure
// reports itself only when publish succeeded, so it never hides the cause.
function publishStaged(
  staged: StagedFile,
  value: string | Uint8Array,
  {
    beforeRename,
    afterPublish,
  }: { beforeRename?: () => void; afterPublish?: () => void } = {},
): boolean {
  const syncForSkillRecovery = isSkillRecoveryRecord(staged.destination)
  const directory = dirname(staged.destination)
  let published: boolean

  try {
    // Persist the new journal folder's entry in .atlas before writing a journal.
    if (staged.directoryCreated && isSkillJournal(staged.destination))
      syncPublishedDirectory(dirname(directory))

    staged.write(value, { syncForSkillRecovery })
    published = staged.publish(beforeRename)

    if (published) {
      afterPublish?.()

      if (syncForSkillRecovery) syncPublishedDirectory(directory)
    }
  } catch (error) {
    try {
      staged.discard()
    } catch {
      // The publish failure explains the stop.
    }

    throw error
  }

  staged.discard()

  return published
}

function syncPublishedDirectory(directory: string): void {
  // Node does not support fsync on a directory on Windows.
  if (process.platform === 'win32') return

  const handle = openSync(directory, 'r')

  try {
    fsyncSync(handle)
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException

    // Some mounts, including WSL drvfs, reject directory fsync.
    if (code !== 'EINVAL' && code !== 'ENOTSUP') throw error
  } finally {
    closeSync(handle)
  }
}
