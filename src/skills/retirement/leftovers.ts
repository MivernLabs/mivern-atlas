import { join } from 'node:path'
import { type Diagnostic } from '../../project/index.ts'
import {
  type PathValue,
  stat,
  fileIdentity,
  tryPhysicalPath,
  isAccessDenied,
} from '../../files/index.ts'
import { coverSkillDirs } from '../../hosts/index.ts'
import {
  type InstallPath,
  type SkillScope,
  type SkillSelection,
  installRecords,
} from '../state/index.ts'
import { unprovenCopy } from '../kept-copy.ts'
import { decodeRoute } from '../routes.ts'
import { marker } from '../resources.ts'
import { type RetirementCheck } from './check.ts'
import { type HostFolders, isUnsearchableFolder } from './host-folders.ts'
import { unreadableLeftover } from './leftover-access.ts'
import {
  leftoverMessage,
  retirementErrorDiagnostic,
} from './leftover-message.ts'

// Doctor's report of what interrupted runs and kept copies leave in host
// skill folders. Atlas deletes neither, so each finding gives the command
// that deletes it by hand.

// Skill copies that still hold an Atlas ownership file in a host folder the
// skill is no longer selected for. Atlas keeps a copy it cannot show it
// created, so a removal, a host change or an older Atlas can leave one.
// stopped holds the copy paths of journals that stop sync. Sync stops
// before it finishes, recovers or retires anything there, so such a copy
// gets no line, and the journal's line reports the stop.
export function leftoverCopies(options: {
  root: PathValue
  scope: SkillScope
  bases: string[]
  folders: HostFolders
  state: {
    selections: Record<string, SkillSelection>
    installs?: Record<string, InstallPath[]>
  }
  pending: ReadonlySet<string>
  stopped: ReadonlySet<string>
  syncStops: boolean
  flags: string | undefined
  denied: ReadonlySet<string>
  deniedIdentities?: ReadonlySet<string>
  skillFiles?: (name: string) => readonly { path: string }[] | undefined
  sources?: ReadonlySet<string>
  label: (file: string) => string
  retirement: RetirementCheck
}): {
  diagnostics: Diagnostic[]
  failedCopies: Set<string>
  failedIdentities: Set<string>
} {
  const {
    root,
    scope,
    bases,
    folders,
    state,
    pending,
    stopped,
    syncStops,
    flags,
    denied,
    deniedIdentities,
    skillFiles,
    sources,
    label,
    retirement,
  } = options

  const diagnostics: Diagnostic[] = []
  const failedCopies = new Set<string>()
  const failedIdentities = new Set<string>()
  const seen = new Set<string>()

  const markFailed = (copy: string, physicalCopy: string) => {
    failedCopies.add(copy)
    failedCopies.add(physicalCopy)

    const identity = tryIdentity(copy)

    if (identity !== undefined) failedIdentities.add(identity)
  }

  const reportLeftover = (entryOptions: {
    name: string
    requested: string
    copy: string
    physicalCopy: string
    retired: ReturnType<RetirementCheck['retire']>
    fallbackFile?: string
  }) => {
    const { name, requested, copy, physicalCopy, retired, fallbackFile } =
      entryOptions

    if (
      retired !== undefined &&
      retired !== 'failed' &&
      'error' in retired &&
      retired.blocked === undefined
    ) {
      diagnostics.push(
        retirementErrorDiagnostic({
          name,
          requested: join(requested, name),
          copy,
          error: retired.error,
          fallbackFile,
          label,
        }),
      )

      markFailed(copy, physicalCopy)

      return
    }

    diagnostics.push({
      ok: true,
      level: 'warn',
      file: label(join(requested, name, marker)),
      message: leftoverMessage({
        root,
        scope,
        name,
        copy,
        pending: pending.has(copy),
        syncStops,
        flags,
        retired,
        sources,
      }),
    })
  }

  for (const requested of bases) {
    const folder = folders.read(requested, 'leftover skill copies')

    if (folder === undefined) continue

    for (const entry of folder.entries) {
      const copy = join(folder.base, entry.name)

      if (
        !entry.isDirectory() ||
        entry.name.startsWith('.') ||
        seen.has(copy) ||
        stopped.has(copy)
      )
        continue

      seen.add(copy)

      const physicalCopy = tryPhysicalPath(copy) ?? copy

      // The copy's route or path check already reported a denial or route
      // failure, so the leftover scan skips it.
      if (
        denied.has(copy) ||
        denied.has(physicalCopy) ||
        hasDeniedIdentity(copy, deniedIdentities)
      )
        continue

      const target = retirement.targetOf(copy)

      const selection = Object.hasOwn(state.selections, entry.name)
        ? state.selections[entry.name]!
        : undefined

      // A personal selection without hosts follows whichever hosts are
      // active, so every host folder is selected for it.
      const portable =
        selection !== undefined &&
        scope === 'user' &&
        !selection.fixedHosts &&
        selection.hosts.length === 0

      const dirs = selection
        ? coverSkillDirs(selection.hosts, scope).map((dir) =>
            join(root.written, dir),
          )
        : []

      // A linked host folder or a case-only rename on a case-insensitive disk
      // can lead a host sync installs for to this same folder. Sync keeps
      // using it, so it is no leftover.
      const syncTarget = target !== undefined

      const selectedForFolder =
        portable || dirs.includes(requested) || syncTarget

      let marked: boolean
      let unreadCopy = false

      try {
        try {
          stat(copy)
        } catch (error) {
          unreadCopy = true
          throw error
        }

        marked = stat(join(copy, marker))?.isFile() === true
      } catch (error) {
        if (!isAccessDenied(error)) throw error

        const realCopy = join(
          tryPhysicalPath(folder.base) ?? folder.base,
          entry.name,
        )

        const recorded =
          !syncTarget &&
          !pending.has(copy) &&
          !unreadCopy &&
          selection !== undefined &&
          recordedCopy(root, scope, entry.name, copy, state)

        if (recorded) {
          const retired = retirement.retire(entry.name, copy)

          if (retired !== undefined && retired !== 'failed') {
            reportLeftover({
              name: entry.name,
              requested,
              copy,
              physicalCopy,
              retired,
              fallbackFile: isUnsearchableFolder(copy)
                ? join(requested, entry.name)
                : join(requested, entry.name, marker),
            })

            continue
          }
        }

        const result = unreadableLeftover({
          root,
          scope,
          name: entry.name,
          requested,
          copy,
          realCopy,
          unreadCopy,
          pending: pending.has(copy),
          target,
          retirement,
          files: skillFiles?.(target?.name ?? entry.name),
          folders,
          label,
          error,
        })

        if (result.diagnostic) diagnostics.push(result.diagnostic)
        if (result.failed) markFailed(copy, physicalCopy)

        continue
      }

      if (!marked || selectedForFolder) continue

      // A copy that this machine's install record shows Atlas created gets
      // the checks sync's retirement makes, so doctor says what sync does.
      const retired =
        !pending.has(copy) &&
        selection &&
        recordedCopy(root, scope, entry.name, copy, state)
          ? retirement.retire(entry.name, copy)
          : undefined

      reportLeftover({
        name: entry.name,
        requested,
        copy,
        physicalCopy,
        retired,
      })
    }
  }

  return { diagnostics, failedCopies, failedIdentities }
}

// Whether this machine's install record shows that Atlas created the copy:
// the record names its path, the folder is still the recorded one and Atlas
// did not adopt it. Sync then moves or retires the copy itself.
function recordedCopy(
  root: PathValue,
  scope: SkillScope,
  name: string,
  copy: string,
  state: { installs?: Record<string, InstallPath[]> },
): boolean {
  const identity = fileIdentity(copy)
  const physical = (path: string) => tryPhysicalPath(path) ?? path

  return (installRecords(state, name) ?? []).some((record) => {
    try {
      const route = decodeRoute(root, scope, name, record)

      return (
        physical(route.destination) === physical(copy) &&
        unprovenCopy(record, identity) === undefined
      )
    } catch {
      return false
    }
  })
}

function hasDeniedIdentity(
  copy: string,
  deniedIdentities?: ReadonlySet<string>,
): boolean {
  if (!deniedIdentities || deniedIdentities.size === 0) return false

  const identity = tryIdentity(copy)

  return identity !== undefined && deniedIdentities.has(identity)
}

function tryIdentity(copy: string): string | undefined {
  try {
    return fileIdentity(copy)
  } catch {
    return undefined
  }
}
