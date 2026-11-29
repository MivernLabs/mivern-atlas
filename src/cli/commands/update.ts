import { writeProjectReport } from '../operation-report.ts'
import { type Invocation } from '../arguments.ts'
import { type ProjectContext, updatePacks } from '../../project/index.ts'

export async function runUpdate(
  _invocation: Invocation,
  project: ProjectContext,
  started: number,
): Promise<void> {
  writeProjectReport(await updatePacks(project), started)
}
