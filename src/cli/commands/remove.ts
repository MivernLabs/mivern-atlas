import { writeProjectReport } from '../operation-report.ts'
import { type Invocation } from '../arguments.ts'
import { type ProjectContext, removePack } from '../../project/index.ts'

export async function runRemove(
  { values, positionals }: Invocation,
  project: ProjectContext,
  started: number,
): Promise<void> {
  const [, pack] = positionals

  writeProjectReport(await removePack(project, pack!, values.path), started)
}
