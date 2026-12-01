import { join } from 'node:path'
import { mark } from '../../output/index.ts'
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
import {
  deleteAdvice,
  unprovenCopy,
  unpinnedSourceReason,
} from '../kept-copy.ts'
import { decodeRoute } from '../routes.ts'
import { marker } from '../resources.ts'
import {
  blockedRetirementAdvice,
  failedSkillNote,
  recordStopNote,
  syncEffect,
} from '../sync-advice.ts'
import { hasLocalEdits } from '../ownership.ts'
import { type ObsoleteCopy } from './retire.ts'
import { type RetirementCheck } from './check.ts'
import { type HostFolders, isUnsearchableFolder } from './host-folders.ts'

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
  label: (file: string) => string
  retirement: RetirementCheck
}): Diagnostic[] {
  const {
    root,
    scope,
    bases,
    folders,
    state,
    pending,
    stopped,
    syncStops,
    label,
    retirement,
  } = options

  const diagnostics: Diagnostic[] = []
  const seen = new Set<string>()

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

      let marked: boolean

      try {
        marked = stat(join(copy, marker))?.isFile() === true
      } catch (error) {
        if (!isAccessDenied(error)) throw error

        if (isUnsearchableFolder(copy)) {
          folders.skip(
            join(requested, entry.name),
            'leftover skill copies',
            join(tryPhysicalPath(folder.base) ?? folder.base, entry.name),
          )
        } else {
          diagnostics.push({
            ok: true,
            level: 'warn',
            file: label(join(requested, entry.name, marker)),
            message:
              'Atlas cannot read this entry. Doctor skipped it while scanning for leftover skill copies.',
          })
        }

        continue
      }

      if (!marked) continue

      // A copy that this machine's install record shows Atlas created gets
      // the checks sync's retirement makes, so doctor says what sync does.
      const retired =
        !pending.has(copy) &&
        selection &&
        recordedCopy(root, scope, entry.name, copy, state)
          ? retirement.retire(entry.name, copy)
          : undefined

      const named = ['Skill copy "', mark('skill', entry.name), '"']

      const recorded = [
        ...named,
        " is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it",
      ]

      const sync = mark('command', 'atlas sync')

      const unselected = [
        ...named,
        ' holds an Atlas ownership file, but the skill is not selected for this folder.',
      ]

      const message = pending.has(copy)
        ? [
            ...unselected,
            ' ',
            ...(syncStops
              ? recordStopNote(
                  " before it finishes this copy's recorded removal",
                )
              : [
                  'Run ',
                  sync,
                  ' to finish its recorded removal.',
                  ...failedSkillNote(),
                ]),
          ]
        : retired === 'failed'
          ? [
              ...recorded,
              '. ',
              sync,
              ' handles it once the failure above is fixed.',
            ]
          : retired?.blocked
            ? [
                ...recorded,
                '. ',
                ...blockedRetirementAdvice(
                  'moves or removes it',
                  retired.blocked,
                  syncStops,
                ),
              ]
            : retired?.copy.removable
              ? [
                  ...recorded,
                  '. ',
                  ...syncEffect('moves or removes it.', syncStops),
                ]
              : retired?.copy.skip === unpinnedSourceReason
                ? [
                    ...recorded,
                    '. This copy may hold the source folder of another selected skill that the lock does not pin. ',
                    sync,
                    ' decides what to do with the copy once it loads that skill.',
                    ...(retired.copy.advice ?? []),
                  ]
                : retired
                  ? [
                      ...recorded,
                      ', but ',
                      sync,
                      ` keeps it because ${keptReason(retired.copy, copy, scope)}.`,
                      ...(retired.copy.advice ?? []),
                    ]
                  : [
                      ...unselected,
                      ' Atlas did not delete it because it cannot show that it created it on this machine.',
                      ...deleteAdvice(root, scope, copy),
                    ]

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
