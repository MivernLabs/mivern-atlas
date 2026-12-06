import { join } from 'node:path'
import { isProgrammingError } from '../../errors/index.ts'
import { proposalsFolder, stat } from '../../files/index.ts'
import { diagnostic, quantity, type Diagnostic } from '../../output/index.ts'
import { scanProposalRecords } from '../../proposals/index.ts'
import { label, scopedStep, type ProjectContext } from '../context.ts'

export function checkProposals(context: ProjectContext): Diagnostic[] {
  const file = label(context, join(context.directory, proposalsFolder))
  const action = ['Run ', ...scopedStep(context, 'atlas rules proposals'), '.']

  try {
    if (!stat(context.directory)?.isDirectory()) return []

    const { records, issues } = scanProposalRecords(context)

    const diagnostics = issues.map(({ file, id, error, declinable }) =>
      diagnostic(
        'warn',
        file,
        `[${error.code}] Atlas could not read this proposal record.`,
        declinable
          ? ['Run ', ...scopedStep(context, `atlas rules decline ${id}`), '.']
          : [error.why ?? error.what],
      ),
    )

    if (records.length > 0)
      diagnostics.unshift(
        diagnostic(
          'info',
          file,
          `${quantity(records.length, 'pending rule proposal')}.`,
          action,
        ),
      )

    return diagnostics
  } catch (error) {
    if (isProgrammingError(error)) throw error

    return [
      diagnostic(
        'info',
        file,
        'Atlas could not read the proposal directory.',
        action,
      ),
    ]
  }
}
