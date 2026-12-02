import { type Diagnostic } from '../project/index.ts'
import { fileIdentity } from '../files/index.ts'
import { errorMessage } from '../errors/index.ts'
import {
  type SkillPin,
  type SkillSelection,
  matchingPin,
} from './state/index.ts'
import { type RetirementCheck, formatTargetError } from './retirement/index.ts'

// Diagnostic for an unreadable SKILL.md inside a searchable subfolder during
// the duplicate scan. Returns undefined when an earlier check already reported
// the copy, a failing line with sync's message when sync reads that copy, and
// a warning otherwise.
export function unreadableDuplicateDiagnostic(options: {
  state: {
    selections: Record<string, SkillSelection>
    pins: Record<string, SkillPin>
  }
  requestedCopy: string
  folder: string
  file: string
  error: unknown
  denied?: ReadonlySet<string>
  deniedIdentities?: ReadonlySet<string>
  stopped?: ReadonlySet<string>
  retirement?: RetirementCheck
  skillFiles?: (name: string) => readonly { path: string }[] | undefined
  label: (file: string) => string
}): Diagnostic | undefined {
  const {
    state,
    requestedCopy,
    folder,
    file,
    error,
    denied,
    deniedIdentities,
    stopped,
    retirement,
    skillFiles,
    label,
  } = options

  if (
    denied?.has(folder) ||
    denied?.has(requestedCopy) ||
    hasDeniedIdentity(folder, deniedIdentities) ||
    stopped?.has(folder) ||
    stopped?.has(requestedCopy)
  )
    return undefined

  const target = retirement?.targetOf(folder)

  if (target !== undefined) {
    const selection = Object.hasOwn(state.selections, target.name)
      ? state.selections[target.name]!
      : undefined

    const hasPin =
      selection !== undefined &&
      matchingPin(state, target.name, selection) !== undefined

    if (hasPin) {
      const checked = retirement!.checkTarget(
        target.name,
        target.requested,
        skillFiles?.(target.name),
      )

      const message =
        checked.error !== undefined
          ? formatTargetError(target.name, checked)
          : `Skill "${target.name}" did not sync. ${errorMessage(error)}`

      return { ok: false, level: 'fail', file: label(file), message }
    }
  }

  return {
    ok: true,
    level: 'warn',
    file: label(file),
    message:
      'Atlas cannot read this entry. Doctor skipped it while scanning for duplicate skills.',
  }
}

function hasDeniedIdentity(
  folder: string,
  deniedIdentities?: ReadonlySet<string>,
): boolean {
  if (!deniedIdentities || deniedIdentities.size === 0) return false

  try {
    const identity = fileIdentity(folder)

    return identity !== undefined && deniedIdentities.has(identity)
  } catch {
    return false
  }
}
