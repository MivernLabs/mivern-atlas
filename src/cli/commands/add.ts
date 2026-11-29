import { writeProjectReport } from '../operation-report.ts'
import { type Invocation } from '../arguments.ts'
import { usageError } from '../usage.ts'
import { type ProjectContext, addPack } from '../../project/index.ts'

export async function runAdd(
  { command, values, positionals }: Invocation,
  project: ProjectContext,
  started: number,
): Promise<void> {
  const [, pack] = positionals

  if (pack === undefined) return usageError('Missing pack.', command)

  writeProjectReport(await addPack(project, pack, values.path), started)
}
