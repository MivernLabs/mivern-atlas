import { writeProjectReport } from '../brand.ts'
import { type Invocation } from '../arguments.ts'
import { type ProjectContext, updatePacks } from '../../project/index.ts'

export async function runUpdate(
  _invocation: Invocation,
  project: ProjectContext,
): Promise<void> {
  const started = performance.now()

  writeProjectReport(await updatePacks(project), started)
}
