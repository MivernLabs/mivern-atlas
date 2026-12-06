import { join } from 'node:path'
import { isProgrammingError } from '../../errors/index.ts'
import { proposalsFolder, stat } from '../../files/index.ts'
import { diagnostic, quantity, type Diagnostic } from '../../output/index.ts'
import { pendingProposalIds } from '../../proposals/index.ts'
import { label, scopedStep, type ProjectContext } from '../context.ts'

export function checkProposals(context: ProjectContext): Diagnostic[] {
  const file = label(context, join(context.directory, proposalsFolder))
  const action = ['Run ', ...scopedStep(context, 'atlas rules proposals'), '.']

  try {
    if (!stat(context.directory)?.isDirectory()) return []

    const count = pendingProposalIds(context).length

    if (count === 0) return []

    return [
      diagnostic(
        'info',
        file,
        `${quantity(count, 'pending rule proposal')}.`,
        action,
      ),
    ]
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
