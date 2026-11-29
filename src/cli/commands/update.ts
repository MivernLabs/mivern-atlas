import { writeStatusLines } from '../status.ts'
import { type Invocation } from '../arguments.ts'
import { type ProjectContext, updatePacks } from '../../project/index.ts'

export async function runUpdate(
  _invocation: Invocation,
  project: ProjectContext,
): Promise<void> {
  writeStatusLines(await updatePacks(project))
}
