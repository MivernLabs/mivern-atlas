import { join, relative } from 'node:path'
import { type Diagnostic } from '../../output/index.ts'
import {
  type PathValue,
  UnsafeDestination,
  inside,
  portablePath,
  windowsSpelling,
} from '../../files/index.ts'
import { errorMessage } from '../../errors/index.ts'
import { SkillLineEndingError } from '../checkout-line-endings.ts'
import { type SkillScope } from '../state/index.ts'
import { BlockedSkillCopy } from '../copy-obstruction.ts'
import { EditedMarkerUpdateStop } from '../marker-messages.ts'
import { skillDestination, skillResources } from '../routes.ts'
import { isUnsearchableFolder } from './host-folders.ts'
import { type TargetCheckResult } from './targets.ts'

export function didNotSyncMessage(name: string, error: unknown): string {
  return `Skill "${name}" did not sync. ${errorMessage(error)}`
}

function uncachedUnsearchableMessage(
  name: string,
  destination: string,
  error: unknown,
): string {
  const code = (error as NodeJS.ErrnoException).code
  const reason = code ? ` (${code})` : ''

  return `Skill "${name}" cannot sync. Atlas cannot search ${portablePath(destination)}${reason}. Doctor cannot name the exact file without the skill cache. Give Atlas access to that folder, then rerun.`
}

// Reproduces the failure sync reports for a selected copy whose folder cannot
// be searched. Checks Windows destination spelling first, then the pinned
// skill's cached files in bundle order, then the ownership file. When the
// skill cache is missing and Atlas cannot search the folder, doctor names no
// file rather than guessing the bundle order.
export function syncTargetFailure(options: {
  root: PathValue
  scope: SkillScope
  name: string
  requested: string
  copy: string
  files: readonly { path: string }[] | undefined
  unsearchable: boolean
  markerError: unknown
}): string {
  const {
    root,
    scope,
    name,
    requested,
    copy,
    files,
    unsearchable,
    markerError,
  } = options

  if (process.platform === 'win32') {
    try {
      windowsSpelling(copy)
    } catch (error) {
      return errorMessage(error)
    }
  }

  if (files === undefined && unsearchable) {
    return uncachedUnsearchableMessage(name, copy, markerError)
  }

  const resources = skillResources(files ?? [])

  try {
    skillDestination(root, scope, { requested, destination: copy }, resources)
  } catch (error) {
    return error instanceof UnsafeDestination
      ? errorMessage(error)
      : didNotSyncMessage(name, error)
  }

  return didNotSyncMessage(name, markerError)
}

export function formatTargetError(
  name: string,
  result: TargetCheckResult,
  omitRetry = false,
): string {
  const { destination, error, uncachedUnsearchable } = result

  if (error instanceof BlockedSkillCopy) {
    return omitRetry ? error.obstruction : error.message
  }

  if (error instanceof SkillLineEndingError)
    return omitRetry ? error.what : error.recoveryText()

  if (uncachedUnsearchable) {
    return uncachedUnsearchableMessage(name, destination, error)
  }

  return error instanceof UnsafeDestination
    ? errorMessage(error)
    : didNotSyncMessage(name, error)
}

export function targetDiagnosticMessage(
  name: string,
  result: TargetCheckResult,
  omitRetry: boolean,
): Pick<Diagnostic, 'message' | 'recovery'> {
  const { error } = result

  if (error instanceof SkillLineEndingError) {
    return {
      message: error.what,
      recovery: { why: error.why, next: error.next },
    }
  }

  return { message: formatTargetError(name, result, omitRetry) }
}

// The file path to report on a failing line for a target or retirement error.
export function targetErrorFile(
  requested: string,
  destination: string,
  error: unknown,
  fallback = requested,
): string {
  if (error instanceof EditedMarkerUpdateStop) return error.markerPath

  const failed = (error as NodeJS.ErrnoException).path

  if (
    typeof failed === 'string' &&
    inside(destination, failed) &&
    failed !== destination &&
    !isUnsearchableFolder(destination)
  ) {
    return join(requested, relative(destination, failed))
  }

  return fallback
}

// The failing diagnostic for an error thrown while planning retirement of a
// recorded copy, such as an unreadable file inside the copy.
export function retirementErrorDiagnostic(options: {
  name: string
  requested: string
  copy: string
  error: unknown
  fallbackFile?: string
  label: (file: string) => string
}): Diagnostic & { message: string } {
  const { name, requested, copy, error, fallbackFile, label } = options

  const file = targetErrorFile(
    requested,
    copy,
    error,
    fallbackFile ?? requested,
  )

  return {
    ok: false,
    level: 'fail',
    file: label(file),
    message:
      error instanceof UnsafeDestination
        ? errorMessage(error)
        : didNotSyncMessage(name, error),
  }
}
