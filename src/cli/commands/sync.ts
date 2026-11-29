import { renderLines } from '../../output/index.ts'
import { writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { type ProjectContext, syncProject } from '../../project/index.ts'

export async function runSync(
  { values }: Invocation,
  project: ProjectContext,
): Promise<void> {
  writeStdoutLine(
    renderLines(await syncProject(project, values.offline, values['dry-run'])),
  )
}
