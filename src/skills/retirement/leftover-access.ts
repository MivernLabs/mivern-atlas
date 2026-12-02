import { join } from 'node:path'
import { type Diagnostic } from '../../project/index.ts'
import { type PathValue } from '../../files/index.ts'
import { errorMessage } from '../../errors/index.ts'
import { type SkillScope } from '../state/index.ts'
import { marker } from '../resources.ts'
import { readRefusedError } from '../ownership.ts'
import { unresolvedMessage } from '../path-forms.ts'
import { type RetirementCheck, type SyncTargetMatch } from './check.ts'
import { type HostFolders, isUnsearchableFolder } from './host-folders.ts'
import {
  formatTargetError,
  syncTargetFailure,
  targetErrorFile,
} from './leftover-message.ts'

// Handles an access-denied error from stat(copy) or stat(join(copy, marker))
// during the leftover scan. Reports sync's failure when sync needs the copy,
// skips unsearchable subfolders through HostFolders, and warns on any other
// unreadable entry.
export function unreadableLeftover(options: {
  root: PathValue
  scope: SkillScope
  name: string
  requested: string
  copy: string
  realCopy: string
  unreadCopy: boolean
  pending: boolean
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
    name,
    requested,
    copy,
    realCopy,
    unreadCopy,
    pending,
    target,
    retirement,
    files,
    folders,
    label,
    error,
  } = options

  const code = (error as NodeJS.ErrnoException).code!
  const unsearchable = isUnsearchableFolder(copy)

  if (target !== undefined) {
    const checked = retirement.checkTarget(target.name, target.requested, files)

    const message =
      checked.error !== undefined
        ? formatTargetError(target.name, checked)
        : unreadCopy && !unsearchable
          ? `Skill "${target.name}" did not sync. ${errorMessage(error)}`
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
