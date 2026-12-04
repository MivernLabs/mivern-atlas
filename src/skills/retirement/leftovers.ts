import { join } from 'node:path'
import { type Diagnostic } from '../../output/index.ts'
import {
  type PathValue,
  stat,
  tryPhysicalPath,
  isAccessDenied,
} from '../../files/index.ts'
import { coverSkillDirs } from '../../hosts/index.ts'
import {
  type InstallPath,
  type SkillScope,
  type SkillSelection,
} from '../state/index.ts'
import { nonFileMarkerMessage } from '../marker-messages.ts'
import { marker } from '../resources.ts'
import { type SourceFolders } from '../source-holders.ts'
import { type RetirementCheck } from './check.ts'
import { type HostFolders } from './host-folders.ts'
import { leftoverDiagnostic, unreadableLeftover } from './leftover-access.ts'
import { recordedCopy } from './recorded-copy.ts'
import { hasDeniedIdentity, tryIdentity } from './folder-match.ts'

// Doctor's report of what interrupted runs and kept copies leave in host
// skill folders. Atlas deletes neither, so each finding gives the command
// that deletes it by hand.

// Copies with a marker or a retiring route in a host folder the skill
// is no longer selected for. Skip paths whose recovery advice already appears on
// the journal or lock line.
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
  reportedCopies: ReadonlySet<string>
  flags: string | undefined
  denied: ReadonlySet<string>
  deniedIdentities?: ReadonlySet<string>
  skillFiles?: (name: string) => readonly { path: string }[] | undefined
  sources?: SourceFolders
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
    reportedCopies,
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

  for (const requested of bases) {
    const folder = folders.read(requested, 'leftover skill copies')

    if (folder === undefined) continue

    for (const entry of folder.entries) {
      const copy = join(folder.base, entry.name)

      if (
        !entry.isDirectory() ||
        entry.name.startsWith('.') ||
        seen.has(copy) ||
        reportedCopies.has(copy)
      )
        continue

      seen.add(copy)

      const physicalCopy = tryPhysicalPath(copy) ?? copy

      // The copy's route or path check already reported a denial or route
      // failure, so the leftover scan skips it.
      if (
        denied.has(copy) ||
        denied.has(physicalCopy) ||
        reportedCopies.has(physicalCopy) ||
        hasDeniedIdentity(copy, deniedIdentities)
      )
        continue

      let markerEntry
      let unreadCopy = false

      try {
        try {
          stat(copy)
        } catch (error) {
          unreadCopy = true
          throw error
        }

        markerEntry = stat(join(copy, marker))
      } catch (error) {
        if (!isAccessDenied(error)) throw error

        const target = retirement.targetOf(copy)

        const realCopy = join(
          tryPhysicalPath(folder.base) ?? folder.base,
          entry.name,
        )

        const result = unreadableLeftover({
          root,
          scope,
          state,
          name: entry.name,
          requested,
          copy,
          realCopy,
          unreadCopy,
          pending: pending.has(copy),
          flags,
          sources,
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

      const ownSelection = Object.hasOwn(state.selections, entry.name)
        ? state.selections[entry.name]!
        : undefined

      if (
        ownSelection !== undefined &&
        selectedForDir(root, scope, ownSelection, requested)
      )
        continue

      // A linked host folder or a case-only rename on a case-insensitive disk
      // can lead a host sync installs for to this same folder.
      if (retirement.targetOf(copy) !== undefined) continue

      // Match the copy to whichever selected skill's install record leads to
      // this folder on disk, including a case-only rename of a retiring copy.
      const recorded = !pending.has(copy)
        ? recordedCopy(
            root,
            scope,
            entry.name,
            copy,
            state,
            retirement.sameFolder,
          )
        : undefined

      const skillName = recorded?.name ?? entry.name

      const selection = Object.hasOwn(state.selections, skillName)
        ? state.selections[skillName]
        : undefined

      const retired =
        selection !== undefined &&
        (!pending.has(copy) ||
          (markerEntry !== undefined && !markerEntry.isFile()))
          ? retirement.retire(skillName, copy)
          : undefined

      if (!markerEntry && (!retired || retired === 'failed')) continue

      // A non-file entry alone does not show that this is an Atlas copy.
      if (
        markerEntry &&
        !markerEntry.isFile() &&
        (retired === undefined ||
          (retired === 'failed' && recorded === undefined))
      )
        continue

      const result = leftoverDiagnostic({
        root,
        scope,
        name: skillName,
        entryName: entry.name,
        requested,
        copy,
        pending: pending.has(copy),
        replaced: recorded?.replaced,
        adopted: recorded?.adopted,
        hasRecord: recorded !== undefined,
        unmarked: markerEntry === undefined,
        markerIssue: nonFileMarkerMessage(copy, markerEntry),
        flags,
        retired,
        retirement,
        sources,
        label,
      })

      diagnostics.push(result.diagnostic)

      if (result.failed) markFailed(copy, physicalCopy)
    }
  }

  return { diagnostics, failedCopies, failedIdentities }
}

function selectedForDir(
  root: PathValue,
  scope: SkillScope,
  selection: SkillSelection,
  requested: string,
): boolean {
  if (scope === 'user' && !selection.fixedHosts && selection.hosts.length === 0)
    return true

  return coverSkillDirs(selection.hosts, scope).some(
    (dir) => join(root.written, dir) === requested,
  )
}
