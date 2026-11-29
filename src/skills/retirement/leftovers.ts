import { join, dirname, relative } from 'node:path'
import { readdirSync } from 'node:fs'
import { type Diagnostic } from '../../project/index.ts'
import {
  type PathValue,
  stat,
  fileIdentity,
  tryPhysicalPath,
  leadsThroughLink,
  writePath,
  UnsafeDestination,
} from '../../files/index.ts'
import { coverSkillDirs } from '../../hosts/index.ts'
import {
  type InstallPath,
  type SkillScope,
  type SkillSelection,
  installRecords,
} from '../state/index.ts'
import {
  type JournalKind,
  stagingPrefix,
  legacyStagingPrefix,
} from '../transactions.ts'
import {
  deleteAdvice,
  unprovenCopy,
  unpinnedSourceReason,
} from '../kept-copy.ts'
import { decodeRoute } from '../routes.ts'
import { marker } from '../resources.ts'
import {
  linkedStagingAdvice,
  unprovenStaging,
  unprovenStagingAdvice,
} from '../removal/index.ts'
import { hasLocalEdits } from '../ownership.ts'
import { type ObsoleteCopy } from './retire.ts'
import { type RetirementCheck } from './check.ts'

// Doctor's report of what interrupted runs and kept copies leave in host
// skill folders. Atlas deletes neither, so each finding gives the command
// that deletes it by hand.

// Staging folders in the host skill folders and the folders above them. A
// staging folder that a journal names waits for that journal's recovery,
// unless it came with a copied project or profile, which sync drops.
export function leftoverStaging(
  root: PathValue,
  scope: SkillScope,
  bases: string[],
  records: {
    journaled: ReadonlySet<string>
    copied: ReadonlyMap<string, JournalKind>
  },
  label: (file: string) => string,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []

  const locations = [
    ...bases.map((base) => ({ base, prefix: stagingPrefix })),
    ...[...new Set(bases.map(dirname))].flatMap((base) => [
      { base, prefix: legacyStagingPrefix },
      { base, prefix: stagingPrefix },
    ]),
  ]

  const scanned = new Set<string>()

  for (const { base: requested, prefix } of locations) {
    const base = hostFolder(root, scope, requested)
    const key = JSON.stringify([base, prefix])

    if (base === undefined || scanned.has(key)) continue

    scanned.add(key)

    // Journals name staging folders by the path they recorded, under the
    // resolved root. A host folder that now leads through a link reaches
    // another folder, which may be the user's, so a staging-named folder
    // there gets no delete command, as in sync.
    const recordedBase = join(root.resolved, relative(root.written, requested))
    const linked = leadsThroughLink(recordedBase)

    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue

      const folder = join(base, entry.name)
      const recorded = join(recordedBase, entry.name)
      const kind = records.copied.get(recorded) ?? records.copied.get(folder)
      const unproven = linked ? 'linked' : unprovenStaging(folder)

      const advice = linked
        ? linkedStagingAdvice
        : (unprovenStagingAdvice(folder) ?? deleteAdvice(root, scope, folder))

      diagnostics.push({
        ok: true,
        level: 'warn',
        file: label(join(requested, entry.name)),
        message:
          records.journaled.has(recorded) || records.journaled.has(folder)
            ? 'Skill staging directory belongs to a recorded transaction. Run atlas sync to recover it.'
            : kind !== undefined
              ? `Skill staging directory belongs to a recorded ${kind} that this machine did not start, as in a copied project or profile. atlas sync drops the record and ${unproven === 'empty' ? 'removes this empty folder.' : `leaves this folder.${advice}`}`
              : `Skill staging directory is left from an interrupted run. Confirm no Atlas process is running.${advice}`,
      })
    }
  }

  return diagnostics
}

// Skill copies that still hold an Atlas ownership file in a host folder the
// skill is no longer selected for. Atlas keeps a copy it cannot show it
// created, so a removal, a host change or an older Atlas can leave one.
export function leftoverCopies(
  root: PathValue,
  scope: SkillScope,
  bases: string[],
  state: {
    selections: Record<string, SkillSelection>
    installs?: Record<string, InstallPath[]>
  },
  pending: ReadonlySet<string>,
  label: (file: string) => string,
  retirement: RetirementCheck,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  const seen = new Set<string>()

  for (const requested of bases) {
    const base = hostFolder(root, scope, requested)

    if (base === undefined) continue

    for (const entry of readdirSync(base, { withFileTypes: true })) {
      const copy = join(base, entry.name)

      if (
        !entry.isDirectory() ||
        entry.name.startsWith('.') ||
        seen.has(copy) ||
        !stat(join(copy, marker))?.isFile()
      )
        continue

      seen.add(copy)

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

      if (portable || dirs.includes(requested)) continue

      // A linked host folder can lead a host sync installs for to this same
      // folder. Sync keeps using it, so it is no leftover.
      if (
        selection &&
        retirement.targets(entry.name).has(tryPhysicalPath(copy) ?? copy)
      )
        continue

      // A copy that this machine's install record shows Atlas created gets
      // the checks sync's retirement makes, so doctor says what sync does.
      const retired =
        !pending.has(copy) &&
        selection &&
        recordedCopy(root, scope, entry.name, copy, state)
          ? retirement.retire(entry.name, copy)
          : undefined

      const recorded = `Skill copy "${entry.name}" is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it`

      const message = pending.has(copy)
        ? `Skill copy "${entry.name}" holds an Atlas ownership file, but the skill is not selected for this folder. Run atlas sync to finish its recorded removal.`
        : retired === 'failed'
          ? `${recorded}. atlas sync handles it once the failure above is fixed.`
          : retired?.blocked
            ? `${recorded}, but atlas sync stops before it moves or removes it. ${retired.blocked} Then run atlas sync.`
            : retired?.copy.removable
              ? `${recorded}, and atlas sync moves or removes it.`
              : retired?.copy.skip === unpinnedSourceReason
                ? `${recorded}. This copy may hold the source folder of another selected skill that the lock does not pin. atlas sync decides what to do with the copy once it loads that skill.${retired.copy.advice ?? ''}`
                : retired
                  ? `${recorded}, but atlas sync keeps it because ${keptReason(retired.copy, copy, scope)}.${retired.copy.advice ?? ''}`
                  : `Skill copy "${entry.name}" holds an Atlas ownership file, but the skill is not selected for this folder. Atlas did not delete it because it cannot show that it created it on this machine.${deleteAdvice(root, scope, copy)}`

      diagnostics.push({
        ok: true,
        level: 'warn',
        file: label(join(requested, entry.name, marker)),
        message,
      })
    }
  }

  return diagnostics
}

// Why sync keeps a copy it retires, as sync's own message says it.
function keptReason(
  retired: ObsoleteCopy,
  copy: string,
  scope: SkillScope,
): string {
  if (retired.skip) return retired.skip

  return hasLocalEdits(copy, scope === 'user')
    ? 'it has local edits. Back it up before you delete it'
    : 'its ownership could not be verified'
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

// The folder Atlas would write for a host skill folder, or undefined when it
// is missing or unsafe to read.
function hostFolder(
  root: PathValue,
  scope: SkillScope,
  requested: string,
): string | undefined {
  try {
    const base = writePath(root, requested, scope === 'user')

    return stat(base)?.isDirectory() ? base : undefined
  } catch (error) {
    if (
      error instanceof UnsafeDestination ||
      (error as NodeJS.ErrnoException).code === 'ENOTDIR'
    )
      return undefined

    throw error
  }
}
