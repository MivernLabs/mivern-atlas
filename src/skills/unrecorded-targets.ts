import { join } from 'node:path'
import { type Diagnostic } from '../output/index.ts'
import { type PathValue, tryPhysicalPath } from '../files/index.ts'
import { BlockedSkillCopy } from './copy-obstruction.ts'
import { conditionalTargetAdvice } from './sync-advice.ts'
import {
  type RetirementCheck,
  formatTargetError,
  targetErrorFile,
} from './retirement/index.ts'

// Checks selected install targets that have no recorded route, such as a new
// host folder blocked by an unmanaged copy or a copied profile without local
// install records.
export function unrecordedTargetDiagnostics(options: {
  root: PathValue
  name: string
  installDirs: readonly string[]
  checkedRequested: ReadonlySet<string>
  checkedDestinations: ReadonlySet<string>
  stoppedCopies: ReadonlySet<string>
  pending: ReadonlySet<string>
  syncStops: boolean
  loadStop?: readonly string[]
  skillFiles?: (name: string) => readonly { path: string }[] | undefined
  label: (file: string) => string
  retirement: RetirementCheck
  markDenied: (path: string) => void
}): Diagnostic[] {
  const {
    root,
    name,
    installDirs,
    checkedRequested,
    checkedDestinations,
    stoppedCopies,
    pending,
    syncStops,
    loadStop,
    skillFiles,
    label,
    retirement,
    markDenied,
  } = options

  const diagnostics: Diagnostic[] = []

  for (const dir of installDirs) {
    const requested = join(root.written, dir, name)
    const resolved = tryPhysicalPath(requested) ?? requested

    if (
      checkedRequested.has(requested) ||
      (checkedDestinations.has(resolved) &&
        retirement.overlapError(requested) === undefined) ||
      stoppedCopies.has(resolved)
    )
      continue

    const checked = retirement.checkTarget(name, requested, skillFiles?.(name))

    const recovering = pending.has(resolved) || pending.has(checked.destination)

    if (
      checked.error === undefined ||
      stoppedCopies.has(checked.destination) ||
      (recovering && !(checked.error instanceof BlockedSkillCopy))
    )
      continue

    const file = targetErrorFile(requested, checked.destination, checked.error)

    if (checked.error === retirement.overlapError(requested))
      retirement.markOverlapReported()

    const message = formatTargetError(
      name,
      checked,
      syncStops || Boolean(loadStop?.length),
    )

    diagnostics.push(
      loadStop?.length
        ? {
            ok: true,
            level: 'warn',
            file: label(file),
            message: conditionalTargetAdvice(message, loadStop),
          }
        : { ok: false, level: 'fail', file: label(file), message },
    )

    markDenied(requested)
    markDenied(checked.destination)
  }

  return diagnostics
}
