import { join, relative } from 'node:path'
import {
  mark,
  scopedCommandParts,
  type OutputPart,
} from '../../output/index.ts'
import { type Diagnostic } from '../../project/index.ts'
import {
  type PathValue,
  UnsafeDestination,
  inside,
  portablePath,
  windowsSpelling,
} from '../../files/index.ts'
import { errorMessage } from '../../errors/index.ts'
import { type SkillScope } from '../state/index.ts'
import { BlockedSkillCopy } from '../copy-obstruction.ts'
import { skillDestination, skillResources } from '../routes.ts'
import { deleteAdvice, heldSource, unpinnedSourceReason } from '../kept-copy.ts'
import {
  blockedRetirementAdvice,
  failedSkillNote,
  recordStopNote,
  syncEffect,
} from '../sync-advice.ts'
import { editedCopy } from '../removal/candidates.ts'
import { missingBundleMessage, pinnedFiles } from '../ownership.ts'
import { isUnsearchableFolder } from './host-folders.ts'
import { type ObsoleteCopy } from './retire.ts'
import { type RetirementCheck } from './check.ts'
import { type TargetCheckResult } from './targets.ts'

// The doctor warning message for a leftover skill copy, describing whether
// sync removes, moves, or keeps it and giving a delete command when Atlas
// cannot show that it created the copy on this machine.
export function leftoverMessage(options: {
  root: PathValue
  scope: SkillScope
  name: string
  copy: string
  pending: boolean
  syncStops: boolean
  flags: string | undefined
  retired: ReturnType<RetirementCheck['retire']>
  sources?: ReadonlySet<string>
}): OutputPart[] {
  const {
    root,
    scope,
    name,
    copy,
    pending,
    syncStops,
    flags,
    retired,
    sources,
  } = options

  const named = ['Skill copy "', mark('skill', name), '"']

  const recorded = [
    ...named,
    " is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it",
  ]

  const sync = mark('command', 'atlas sync')

  const unselected = [
    ...named,
    ' holds an Atlas ownership file, but the skill is not selected for this folder.',
  ]

  if (pending) {
    return [
      ...unselected,
      ' ',
      ...(syncStops
        ? recordStopNote(" before it finishes this copy's recorded removal")
        : [
            'Run ',
            ...scopedCommandParts('atlas sync', flags),
            ' to finish its recorded removal.',
            ...failedSkillNote(),
          ]),
    ]
  }

  if (retired === 'failed') {
    return [
      ...recorded,
      '. ',
      sync,
      ' handles it once the failure above is fixed.',
    ]
  }

  if (retired?.blocked) {
    return [
      ...recorded,
      '. ',
      ...blockedRetirementAdvice({
        effect: 'moves or removes it',
        reason: retired.blocked,
        syncStops,
        flags,
      }),
    ]
  }

  if (retired && 'copy' in retired) {
    if (retired.copy.removable)
      return [
        ...recorded,
        '. ',
        ...syncEffect('moves or removes it.', syncStops, flags),
      ]

    if (retired.copy.skip === unpinnedSourceReason) {
      return [
        ...recorded,
        '. This copy may hold the source folder of another selected skill that the lock does not pin. ',
        sync,
        ' decides what to do with the copy once it loads that skill.',
        ...(retired.copy.advice ?? []),
      ]
    }

    if (!retired.copy.skip && retired.missingBundle)
      return [
        ...recorded,
        `. ${missingBundleMessage} `,
        sync,
        ' checks the copy again after it loads the skill.',
        ...(retired.copy.advice ?? []),
      ]

    return [
      ...recorded,
      ', but ',
      sync,
      ` keeps it because ${keptReason(retired.copy, copy, root, scope)}.`,
      ...(retired.copy.advice ?? []),
    ]
  }

  const held = sources && heldSource(copy, undefined, sources)

  if (held)
    return [...unselected, ` Atlas did not delete it because ${held.reason}.`]

  return [
    ...unselected,
    ' Atlas did not delete it because it cannot show that it created it on this machine.',
    ...deleteAdvice(root, scope, copy),
  ]
}

// Why sync keeps a copy it retires, as sync's own message says it.
function keptReason(
  retired: ObsoleteCopy,
  copy: string,
  root: PathValue,
  scope: SkillScope,
): string {
  if (retired.skip) return retired.skip

  return editedCopy(copy, scope === 'user', () =>
    pinnedFiles(root, retired.pin),
  )
    ? 'it has local edits. Back it up before you delete it'
    : 'its ownership could not be verified'
}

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

  if (files === undefined && unsearchable)
    return uncachedUnsearchableMessage(name, copy, markerError)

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

  if (error instanceof BlockedSkillCopy)
    return omitRetry ? error.obstruction : error.message

  if (uncachedUnsearchable)
    return uncachedUnsearchableMessage(name, destination, error)

  return error instanceof UnsafeDestination
    ? errorMessage(error)
    : didNotSyncMessage(name, error)
}

// The file path to report on a failing line for a target or retirement error.
export function targetErrorFile(
  requested: string,
  destination: string,
  error: unknown,
  fallback = requested,
): string {
  const failed = (error as NodeJS.ErrnoException).path

  if (
    typeof failed === 'string' &&
    inside(destination, failed) &&
    failed !== destination &&
    !isUnsearchableFolder(destination)
  )
    return join(requested, relative(destination, failed))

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
}): Diagnostic {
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
