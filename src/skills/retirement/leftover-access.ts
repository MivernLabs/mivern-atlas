import { join } from 'node:path'
import { type Diagnostic } from '../../project/index.ts'
import { type PathValue, portablePath, stat } from '../../files/index.ts'
import { errorMessage } from '../../errors/index.ts'
import {
  type SkillPin,
  type SkillScope,
  type SkillSelection,
  matchingPin,
} from '../state/index.ts'
import { marker } from '../resources.ts'
import { readRefusedError } from '../ownership.ts'
import { unresolvedMessage } from '../path-forms.ts'
import { type RetirementCheck } from './check.ts'
import { type HostFolders, isUnsearchableFolder } from './host-folders.ts'
import { syncTargetFailure } from './leftover-message.ts'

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
  syncTarget: boolean
  recorded: boolean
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
    syncTarget,
    recorded,
    files,
    folders,
    label,
    error,
  } = options

  const code = (error as NodeJS.ErrnoException).code!
  const unsearchable = isUnsearchableFolder(copy)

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

  if (syncTarget) {
    return {
      diagnostic: {
        ok: false,
        level: 'fail',
        file: label(
          unreadCopy || unsearchable
            ? join(requested, name)
            : join(requested, name, marker),
        ),
        message:
          unreadCopy && !unsearchable
            ? `Skill "${name}" did not sync. ${errorMessage(error)}`
            : syncTargetFailure({
                root,
                scope,
                name,
                requested: join(requested, name),
                copy,
                files,
                unsearchable,
                markerError: error,
              }),
      },
      failed: true,
    }
  }

  if (pending || recorded) {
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

// Diagnostic for an unreadable SKILL.md inside a searchable subfolder during
// the duplicate scan. Returns undefined when an earlier check already reported
// the copy, a failing line with sync's message when sync reads that file, and
// a warning otherwise.
export function unreadableDuplicateDiagnostic(options: {
  root: PathValue
  scope: SkillScope
  state: {
    selections: Record<string, SkillSelection>
    pins: Record<string, SkillPin>
  }
  requestedCopy: string
  folder: string
  file: string
  name: string
  error: unknown
  phase: 'stat' | 'read'
  denied?: ReadonlySet<string>
  stopped?: ReadonlySet<string>
  pending?: ReadonlySet<string>
  retirement?: RetirementCheck
  skillFiles?: (name: string) => readonly { path: string }[] | undefined
  label: (file: string) => string
}): Diagnostic | undefined {
  const {
    root,
    scope,
    state,
    requestedCopy,
    folder,
    file,
    name,
    error,
    phase,
    denied,
    stopped,
    pending,
    retirement,
    skillFiles,
    label,
  } = options

  if (
    denied?.has(folder) ||
    denied?.has(requestedCopy) ||
    stopped?.has(folder) ||
    stopped?.has(requestedCopy)
  )
    return undefined

  const selection = Object.hasOwn(state.selections, name)
    ? state.selections[name]!
    : undefined

  const hasPin =
    selection !== undefined && matchingPin(state, name, selection) !== undefined

  const syncTarget =
    hasPin && !pending?.has(folder) && retirement?.targets(name).has(folder)

  if (syncTarget) {
    const message =
      phase === 'stat'
        ? syncTargetFailure({
            root,
            scope,
            name,
            requested: requestedCopy,
            copy: folder,
            files: skillFiles?.(name),
            unsearchable: false,
            markerError: error,
          })
        : hasOwnershipMarker(folder)
          ? `Skill "${name}" did not sync. ${errorMessage(error)}`
          : `Skill "${name}" did not sync. Cannot check unmanaged skill "${portablePath(folder)}": ${errorMessage(error)}`

    return { ok: false, level: 'fail', file: label(file), message }
  }

  return {
    ok: true,
    level: 'warn',
    file: label(file),
    message:
      'Atlas cannot read this entry. Doctor skipped it while scanning for duplicate skills.',
  }
}

function hasOwnershipMarker(folder: string): boolean {
  try {
    return stat(join(folder, marker))?.isFile() === true
  } catch {
    return false
  }
}
