import { writeStatusLines } from '../status.ts'
import { type Invocation } from '../arguments.ts'
import { usageError } from '../usage.ts'
import { type ProjectContext, addSource } from '../../project/index.ts'

export async function runSource(
  { command, values, positionals }: Invocation,
  project: ProjectContext,
): Promise<void> {
  const [, pack, alias, target] = positionals

  if (pack !== 'add' || alias === undefined || target === undefined)
    return usageError('Expected source add.', command)

  writeStatusLines(
    await addSource(project, alias, target, values.ref, values.path),
  )
}
