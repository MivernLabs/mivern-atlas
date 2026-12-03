import {
  accessSync,
  closeSync,
  constants,
  openSync,
  readdirSync,
} from 'node:fs'
import { isAccessDenied, portablePath } from './paths.ts'
import { deniedReadMessage, type ReadKind, statForRead } from './read-access.ts'
import { readRegularBytes } from './writes.ts'

function stateReadFailure(path: string, kind: ReadKind, error: unknown): never {
  if (!isAccessDenied(error)) throw error

  throw new Error(deniedReadMessage(path, kind), { cause: error })
}

// Check access before resolving a state path. Never open a link.
export function checkStateReadAccess(path: string, kind: ReadKind = 'file') {
  const entry = statForRead(path, kind)

  if (kind === 'directory' && entry?.isDirectory()) {
    if (readStateDirectory(path) === undefined) return
  }

  if (kind === 'file' && entry?.isFile()) {
    try {
      closeSync(openSync(path, 'r'))
    } catch (error) {
      // A concurrent command can finish and remove a journal.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return

      stateReadFailure(path, kind, error)
    }
  }

  return entry
}

export function readStateDirectory(path: string): string[] | undefined {
  try {
    // Listing needs read access. Looking up the listed entries needs search.
    accessSync(path, constants.X_OK)

    return readdirSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return

    stateReadFailure(path, 'directory', error)
  }
}

export function readStateBytes(
  path: string,
  label?: string,
): Buffer | undefined {
  const entry = statForRead(path)

  try {
    return readRegularBytes(path, entry, label)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return

    stateReadFailure(path, 'file', error)
  }
}

export function decodeStateText(
  bytes: Uint8Array,
  path: string,
  invalid?: (cause: unknown) => Error,
  label = portablePath(path),
): string {
  try {
    // Preserve the leading BOM so each caller handles it as before.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes,
    )
  } catch (cause) {
    throw (
      invalid?.(cause) ??
      new Error(
        `Cannot read ${label}. It is not valid UTF-8. Save it as UTF-8, then rerun the command.`,
        { cause },
      )
    )
  }
}

export function readStateText(
  path: string,
  invalid?: (cause: unknown) => Error,
  label?: string,
): string | undefined {
  const bytes = readStateBytes(path, label)

  return bytes === undefined
    ? undefined
    : decodeStateText(bytes, path, invalid, label)
}
