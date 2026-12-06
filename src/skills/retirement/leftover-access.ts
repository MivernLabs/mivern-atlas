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
import { adviceLine } from '../sync-advice.ts'
import { type SourceFolders } from '../source-holders.ts'
import { type RetirementCheck } from './check.ts'
import { type SyncTargetMatch } from './targets.ts'
import { recordedCopy } from './recorded-copy.ts'
import { type HostFolders, isUnsearchableFolder } from './host-folders.ts'
import {
  didNotSyncMessage,
  retirementErrorDiagnostic,
  syncTargetFailure,
  targetDiagnosticMessage,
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
  unmarked?: boolean
  markerIssue?: string | undefined
  flags: string | undefined
  retirement: RetirementCheck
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
    unmarked,
    markerIssue,
    flags,
    retired,
    retirement,
    sources,
    fallbackFile,
    label,
  } = options

  if (retired !== undefined && retired !== 'failed' && 'error' in retired) {
    const failure = retirementErrorDiagnostic({
      name,
      requested: join(requested, entryName),
      copy,
      error: retired.error,
      fallbackFile,
      label,
    })

    // Sync stops on this retirement after the skill's own target, even when
    // that target blocks sync first.
    const diagnostic = retirement.targetAdvice.retirement(
      retired.requested,
      failure.file,
      failure.message,
      name,
    )

    return { diagnostic, failed: true }
  }

  const folder = join(requested, entryName)

  const file = label(
    unmarked ||
      (retired &&
        retired !== 'failed' &&
        'copy' in retired &&
        retired.copy.folderIssue === 'unreadable')
      ? folder
      : join(folder, marker),
  )

  return {
    diagnostic: adviceLine({ ok: true, level: 'warn', file }, (earlier) =>
      leftoverMessage({
        root,
        scope,
        name,
        copy,
        pending,
        replaced,
        adopted,
        hasRecord,
        unmarked: unmarked ?? false,
        markerIssue,
        flags,
        retired,
        earlier,
        sources,
      }),
    ),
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
          flags,
          retired,
          retirement,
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
        ? targetDiagnosticMessage(
            target.name,
            checked,
            retirement.targetAdvice.conditional,
          )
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

    return {
      diagnostic: retirement.targetAdvice.line(
        target.requested,
        label(file),
        message,
        target.name,
      ),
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
