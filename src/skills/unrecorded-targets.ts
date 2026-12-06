import { statSync } from 'node:fs'
import { join } from 'node:path'
import { type Diagnostic } from '../output/index.ts'
import { type PathValue } from '../files/index.ts'
import { isProgrammingError } from '../errors/index.ts'
import { physicalIfReadable } from './path-forms.ts'
import { BlockedSkillCopy } from './copy-obstruction.ts'
import {
  type RetirementCheck,
  isUnsearchableFolder,
  targetDiagnosticMessage,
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
    skillFiles,
    label,
    retirement,
    markDenied,
  } = options

  const diagnostics: Diagnostic[] = []

  for (const dir of installDirs) {
    const requested = join(root.written, dir, name)
    // This lookup only matches aliases. The target check reports a path
    // failure with sync's message.
    const resolved = physicalIfReadable(requested)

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

    const file = targetErrorFile(
      requested,
      checked.destination,
      checked.error,
      targetLabel(requested, checked.destination),
    )

    if (checked.error === retirement.overlapError(requested))
      retirement.markOverlapReported()

    const message = targetDiagnosticMessage(
      name,
      checked,
      retirement.targetAdvice.conditional,
    )

    diagnostics.push(
      retirement.targetAdvice.line(requested, label(file), message, name),
    )

    markDenied(requested)
    markDenied(checked.destination)
  }

  return diagnostics
}

// A recorded target's line names the SKILL.md of a folder that Atlas can
// search, so this line does too. A file or an unsearchable folder at the
// copy path keeps the folder's own name. The check follows a link, and an
// entry that Atlas cannot stat keeps the folder's name.
function targetLabel(requested: string, destination: string): string {
  let folder = false

  try {
    folder =
      statSync(destination, { throwIfNoEntry: false })?.isDirectory() ?? false
  } catch (error) {
    if (isProgrammingError(error)) throw error
  }

  return folder && !isUnsearchableFolder(destination)
    ? join(requested, 'SKILL.md')
    : requested
}
