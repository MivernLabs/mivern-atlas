import { lstatSync, renameSync } from 'node:fs'
import { portablePath } from './paths.ts'
import {
  type NativeRenames,
  type RenameOutcome,
  bindNativeRenames,
} from './native-rename.ts'

let native: NativeRenames | null | undefined

function nativeRenames(): NativeRenames | null {
  if (native === undefined) native = bindNativeRenames() ?? null

  return native
}

// Whether this system offers an atomic rename that refuses an existing
// destination. Doctor reports when it does not.
export function atomicNoReplaceAvailable(): boolean {
  return nativeRenames() !== null
}

// A rename that refused an existing destination.
export class DestinationExists extends Error {
  readonly code = 'EEXIST'
}

function failure(
  operation: string,
  first: string,
  second: string,
  outcome: Exclude<RenameOutcome, 'renamed' | 'unsupported'>,
) {
  if (outcome === 'exists')
    return new DestinationExists(
      `Skill destination ${portablePath(second)} already exists. Kept the existing destination.`,
    )

  return Object.assign(
    new Error(
      `Cannot ${operation} skill directories ${portablePath(first)} and ${portablePath(second)}. ${outcome.error}`,
    ),
    { code: outcome.code },
  )
}

// Swaps two directories atomically. Returns false where the platform or file
// system cannot, and the caller then uses its journaled two-step swap.
export function exchangeDirectories(first: string, second: string): boolean {
  const outcome = nativeRenames()?.exchange?.(first, second) ?? 'unsupported'

  if (outcome === 'renamed') return true
  if (outcome === 'unsupported') return false

  throw failure('exchange', first, second, outcome)
}

export function renameDirectoryNoReplace(first: string, second: string): void {
  const outcome = nativeRenames()?.noReplace(first, second) ?? 'unsupported'

  if (outcome === 'renamed') return
  if (outcome === 'unsupported') return checkedRename(first, second)

  throw failure('rename', first, second, outcome)
}

// A rename that refuses an existing destination of any kind, or false where
// the platform or file system has none. A replacing rename never takes its
// place, so a file created at second by another process always survives.
export function renameNoReplaceOnly(first: string, second: string): boolean {
  const outcome = nativeRenames()?.noReplace(first, second) ?? 'unsupported'

  if (outcome === 'renamed') return true
  if (outcome === 'unsupported') return false

  throw failure('rename', first, second, outcome)
}

// Without an atomic no-replace rename, Atlas checks the destination first. A
// destination created after the check survives unless it is an empty folder,
// because rename refuses to replace a file or a folder with content.
function checkedRename(first: string, second: string) {
  if (lstatSync(second, { throwIfNoEntry: false }))
    throw failure('rename', first, second, 'exists')

  renameSync(first, second)
}
