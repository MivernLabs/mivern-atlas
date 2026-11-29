import { writeStatusLines } from '../status.ts'
import { type Invocation } from '../arguments.ts'
import { type ProjectContext, syncProject } from '../../project/index.ts'

export async function runSync(
  { values }: Invocation,
  project: ProjectContext,
): Promise<void> {
  writeStatusLines(
    await syncProject(project, values.offline, values['dry-run']),
  )
}
