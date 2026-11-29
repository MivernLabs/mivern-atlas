import { writeStatusLines } from '../status.ts'
import { type RunWithProgress } from '../../output/index.ts'
import { type Invocation } from '../arguments.ts'
import { usageError } from '../usage.ts'
import { type ProjectContext, addSource } from '../../project/index.ts'

export async function runSource(
  { command, values, positionals }: Invocation,
  project: ProjectContext,
  _started: number,
  progress: RunWithProgress,
): Promise<void> {
  const [, pack, alias, target] = positionals

  if (pack !== 'add' || alias === undefined || target === undefined)
    return usageError('Expected source add.', command)

  const lines = await progress((onProgress) =>
    addSource(
      { ...project, onProgress },
      alias,
      target,
      values.ref,
      values.path,
    ),
  )

  writeStatusLines(lines)
}
