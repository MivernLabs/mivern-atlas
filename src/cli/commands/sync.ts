import { writeProjectReport } from '../operation-report.ts'
import { writeStatusLines } from '../status.ts'
import { type Invocation } from '../arguments.ts'
import { type ProjectContext, syncProject } from '../../project/index.ts'

export async function runSync(
  { values }: Invocation,
  project: ProjectContext,
  started: number,
): Promise<void> {
  const report = await syncProject(project, values.offline, values['dry-run'])

  if (values['dry-run']) writeStatusLines(report.lines)
  else writeProjectReport(report, started)
}
