import { renderLines } from '../../output/index.ts'
import { writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { usageError } from '../usage.ts'
import { type ProjectContext, addPack } from '../../project/index.ts'

export async function runAdd(
  { command, values, positionals }: Invocation,
  project: ProjectContext,
): Promise<void> {
  const [, pack] = positionals

  if (pack === undefined) return usageError('Missing pack.', command)

  writeStdoutLine(renderLines(await addPack(project, pack, values.path)))
}
