import { join } from 'node:path'
import { type Diagnostic } from '../../output/index.ts'
import { type PathValue } from '../../files/index.ts'
import {
  type InstallPath,
  type SkillScope,
  type SkillSelection,
} from '../state/index.ts'
import { marker } from '../resources.ts'
import { readRefusedError } from '../ownership.ts'
import { unresolvedMessage } from '../path-forms.ts'
import { conditionalTargetAdvice } from '../sync-advice.ts'
import { type SourceFolders } from '../source-holders.ts'
import { type RetirementCheck } from './check.ts'
import { type SyncTargetMatch } from './targets.ts'
import { recordedCopy } from './recorded-copy.ts'
import { type HostFolders, isUnsearchableFolder } from './host-folders.ts'
import {
  didNotSyncMessage,
  formatTargetError,
  retirementErrorDiagnostic,
  syncTargetFailure,
  targetErrorFile,
} from './target-errors.ts'
import { leftoverMessage } from './leftover-message.ts'

export function leftoverDiagnostic(options: {
  root: PathValue
  scope: SkillScope
  name: string
  entryName: string
  requested: string
  copy: string
  pending: boolean
  replaced?: boolean
  adopted?: boolean
  hasRecord?: boolean
  markerIssue?: string | undefined
  syncStops: boolean
  loadStop?: readonly string[]
  flags: string | undefined
  retired: ReturnType<RetirementCheck['retire']>
  sources?: SourceFolders
  fallbackFile?: string
  label: (file: string) => string
}): { diagnostic: Diagnostic; failed: boolean } {
  const {
    root,
    scope,
    name,
    entryName,
    requested,
    copy,
    pending,
    replaced,
    adopted,
    hasRecord,
    markerIssue,
    syncStops,
    loadStop,
    flags,
    retired,
    sources,
    fallbackFile,
    label,
  } = options

  if (
    retired !== undefined &&
    retired !== 'failed' &&
    'error' in retired &&
    retired.blocked === undefined
  ) {
    const failure = retirementErrorDiagnostic({
      name,
      requested: join(requested, entryName),
      copy,
      error: retired.error,
      fallbackFile,
      label,
    })

    if (loadStop?.length) {
      return {
        diagnostic: {
          ok: true,
          level: 'warn',
          file: failure.file,
          message: conditionalTargetAdvice(failure.message, loadStop),
        },
        failed: true,
      }
    }

    return { diagnostic: failure, failed: true }
  }

  return {
    diagnostic: {
      ok: true,
      level: 'warn',
      file: label(join(requested, entryName, marker)),
      message: leftoverMessage({
        root,
        scope,
        name,
        copy,
        pending,
        replaced,
        adopted,
        hasRecord,
        markerIssue,
        syncStops,
        loadStop,
        flags,
        retired,
        sources,
      }),
    },
    failed: false,
  }
}

// Handles an access-denied error from stat(copy) or stat(join(copy, marker))
// during the leftover scan. Shares retirement checks for recorded retiring
// copies, reports sync's failure when sync needs the copy, skips unsearchable
// subfolders through HostFolders, and warns on any other unreadable entry.
export function unreadableLeftover(options: {
  root: PathValue
  scope: SkillScope
  state: {
    selections: Record<string, SkillSelection>
    installs?: Record<string, InstallPath[]>
  }
  name: string
  requested: string
  copy: string
  realCopy: string
  unreadCopy: boolean
  pending: boolean
  syncStops: boolean
  loadStop?: readonly string[]
  flags: string | undefined
  sources?: SourceFolders
  target: SyncTargetMatch | undefined
  retirement: RetirementCheck
  files: readonly { path: string }[] | undefined
  folders: HostFolders
  label: (file: string) => string
  error: unknown
}): { diagnostic?: Diagnostic; failed: boolean } {
  const {
    root,
    scope,
    state,
    name,
    requested,
    copy,
    realCopy,
    unreadCopy,
    pending,
    syncStops,
    loadStop,
    flags,
    sources,
    target,
    retirement,
    files,
    folders,
    label,
    error,
  } = options

  const code = (error as NodeJS.ErrnoException).code!
  const unsearchable = isUnsearchableFolder(copy)

  if (target === undefined && !pending && !unreadCopy) {
    const recorded = recordedCopy(
      root,
      scope,
      name,
      copy,
      state,
      retirement.sameFolder,
    )

    const recordedName = recorded?.name

    const selection =
      recordedName !== undefined &&
      Object.hasOwn(state.selections, recordedName)
        ? state.selections[recordedName]
        : undefined

    if (recordedName !== undefined && selection !== undefined) {
      const retired = retirement.retire(recordedName, copy)

      if (retired !== undefined && retired !== 'failed') {
        return leftoverDiagnostic({
          root,
          scope,
          name: recordedName,
          entryName: name,
          requested,
          copy,
          pending: false,
          replaced: recorded?.replaced,
          adopted: recorded?.adopted,
          hasRecord: true,
          syncStops,
          loadStop,
          flags,
          retired,
          sources,
          fallbackFile: unsearchable
            ? join(requested, name)
            : join(requested, name, marker),
          label,
        })
      }
    }
  }

  if (target !== undefined) {
    const checked = retirement.checkTarget(target.name, target.requested, files)

    const message =
      checked.error !== undefined
        ? formatTargetError(target.name, checked, Boolean(loadStop?.length))
        : unreadCopy && !unsearchable
          ? didNotSyncMessage(target.name, error)
          : syncTargetFailure({
              root,
              scope,
              name: target.name,
              requested: target.requested,
              copy: target.destination,
              files,
              unsearchable,
              markerError: error,
            })

    const file = targetErrorFile(
      target.requested,
      checked.destination,
      checked.error ?? error,
      unreadCopy || unsearchable
        ? target.requested
        : join(target.requested, marker),
    )

    if (loadStop?.length) {
      return {
        diagnostic: {
          ok: true,
          level: 'warn',
          file: label(file),
          message: conditionalTargetAdvice(message, loadStop),
        },
        failed: true,
      }
    }

    return {
      diagnostic: { ok: false, level: 'fail', file: label(file), message },
      failed: true,
    }
  }

  if ((unreadCopy || unsearchable) && pending) {
    return {
      diagnostic: {
        ok: false,
        level: 'fail',
        file: label(join(requested, name)),
        message: unresolvedMessage(copy, code),
      },
      failed: true,
    }
  }

  if (pending) {
    return {
      diagnostic: {
        ok: false,
        level: 'fail',
        file: label(join(requested, name, marker)),
        message: readRefusedError(copy, code).message,
      },
      failed: true,
    }
  }

  if (unsearchable) {
    folders.skip(join(requested, name), 'leftover skill copies', realCopy)

    return { failed: false }
  }

  return {
    diagnostic: {
      ok: true,
      level: 'warn',
      file: label(
        unreadCopy ? join(requested, name) : join(requested, name, marker),
      ),
      message:
        'Atlas cannot read this entry. Doctor skipped it while scanning for leftover skill copies.',
    },
    failed: false,
  }
}
