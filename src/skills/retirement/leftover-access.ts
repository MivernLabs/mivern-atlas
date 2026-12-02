import { join } from 'node:path'
import { type Diagnostic } from '../../project/index.ts'
import { type PathValue } from '../../files/index.ts'
import {
  type InstallPath,
  type SkillScope,
  type SkillSelection,
  installRecords,
} from '../state/index.ts'
import { unprovenCopy } from '../kept-copy.ts'
import { decodeRoute } from '../routes.ts'
import { marker } from '../resources.ts'
import { readRefusedError } from '../ownership.ts'
import { unresolvedMessage } from '../path-forms.ts'
import { type RetirementCheck } from './check.ts'
import { type SyncTargetMatch, tryIdentity } from './targets.ts'
import { type HostFolders, isUnsearchableFolder } from './host-folders.ts'
import {
  didNotSyncMessage,
  formatTargetError,
  leftoverMessage,
  retirementErrorDiagnostic,
  syncTargetFailure,
  targetErrorFile,
} from './leftover-message.ts'

// The skill name whose install record on this machine shows that Atlas created
// copy: the record leads to copy on disk, the folder is still the recorded one,
// and Atlas did not adopt it. Checks preferredName first, then all installs.
export function recordedSkillName(
  root: PathValue,
  scope: SkillScope,
  preferredName: string,
  copy: string,
  state: { installs?: Record<string, InstallPath[]> },
  sameFolder: (first: string, second: string) => boolean,
): string | undefined {
  const identity = tryIdentity(copy)

  if (identity === undefined) return undefined

  const matches = (name: string) =>
    (installRecords(state, name) ?? []).some((record) => {
      if (unprovenCopy(record, identity) !== undefined) return false

      try {
        return sameFolder(
          decodeRoute(root, scope, name, record).destination,
          copy,
        )
      } catch {
        return false
      }
    })

  if (matches(preferredName)) return preferredName

  for (const name of Object.keys(state.installs ?? {})) {
    if (name !== preferredName && matches(name)) return name
  }
}

export function leftoverDiagnostic(options: {
  root: PathValue
  scope: SkillScope
  name: string
  entryName: string
  requested: string
  copy: string
  pending: boolean
  syncStops: boolean
  flags: string | undefined
  retired: ReturnType<RetirementCheck['retire']>
  sources?: ReadonlySet<string>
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
    syncStops,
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
    return {
      diagnostic: retirementErrorDiagnostic({
        name,
        requested: join(requested, entryName),
        copy,
        error: retired.error,
        fallbackFile,
        label,
      }),
      failed: true,
    }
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
        syncStops,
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
  flags: string | undefined
  sources?: ReadonlySet<string>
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
    const recordedName = recordedSkillName(
      root,
      scope,
      name,
      copy,
      state,
      retirement.sameFolder,
    )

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
          syncStops,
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
        ? formatTargetError(target.name, checked)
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
