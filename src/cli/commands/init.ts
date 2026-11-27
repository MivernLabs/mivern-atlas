import { type Invocation } from '../arguments.ts'
import { type ProjectContext, initProject } from '../../project/index.ts'

export async function runInit(
  _invocation: Invocation,
  project: ProjectContext,
): Promise<void> {
  console.log(await initProject(project))
}
