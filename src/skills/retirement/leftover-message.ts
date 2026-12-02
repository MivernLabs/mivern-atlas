import { mark, type OutputPart } from '../../output/index.ts'
import {
  type PathValue,
  UnsafeDestination,
  windowsSpelling,
} from '../../files/index.ts'
import { errorMessage } from '../../errors/index.ts'
import { type SkillScope } from '../state/index.ts'
import { skillDestination, skillResources } from '../routes.ts'
import { deleteAdvice, unpinnedSourceReason } from '../kept-copy.ts'
import {
  blockedRetirementAdvice,
  failedSkillNote,
  recordStopNote,
  syncEffect,
} from '../sync-advice.ts'
import { scopedCommandParts } from '../command-scope.ts'
import { hasLocalEdits } from '../ownership.ts'
import { type ObsoleteCopy } from './retire.ts'
import { type RetirementCheck } from './check.ts'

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
}): OutputPart[] {
  const { root, scope, name, copy, pending, syncStops, flags, retired } =
    options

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

  if (retired?.copy.removable)
    return [
      ...recorded,
      '. ',
      ...syncEffect('moves or removes it.', syncStops, flags),
    ]

  if (retired?.copy.skip === unpinnedSourceReason) {
    return [
      ...recorded,
      '. This copy may hold the source folder of another selected skill that the lock does not pin. ',
      sync,
      ' decides what to do with the copy once it loads that skill.',
      ...(retired.copy.advice ?? []),
    ]
  }

  if (retired) {
    return [
      ...recorded,
      ', but ',
      sync,
      ` keeps it because ${keptReason(retired.copy, copy, scope)}.`,
      ...(retired.copy.advice ?? []),
    ]
  }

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
  scope: SkillScope,
): string {
  if (retired.skip) return retired.skip

  return hasLocalEdits(copy, scope === 'user')
    ? 'it has local edits. Back it up before you delete it'
    : 'its ownership could not be verified'
}

// Reproduces the failure sync reports for a selected copy without a recorded
// route: Windows destination spelling first, then the pinned skill's cached
// files in bundle order, then the ownership file.
export function syncTargetFailure(options: {
  root: PathValue
  scope: SkillScope
  name: string
  requested: string
  copy: string
  files: readonly { path: string }[] | undefined
  markerError: unknown
}): string {
  const { root, scope, name, requested, copy, files, markerError } = options

  if (process.platform === 'win32') {
    try {
      windowsSpelling(copy)
    } catch (error) {
      return errorMessage(error)
    }
  }

  const resources = skillResources(files ?? [{ path: 'SKILL.md' }])

  try {
    skillDestination(root, scope, { requested, destination: copy }, resources)
  } catch (error) {
    return error instanceof UnsafeDestination
      ? errorMessage(error)
      : `Skill "${name}" did not sync. ${errorMessage(error)}`
  }

  return `Skill "${name}" did not sync. ${errorMessage(markerError)}`
}
