import { writeProjectReport } from '../brand.ts'
import { writeStatusLines } from '../status.ts'
import { type Invocation } from '../arguments.ts'
import { type ProjectContext, syncProject } from '../../project/index.ts'

export async function runSync(
  { values }: Invocation,
  project: ProjectContext,
): Promise<void> {
  const started = performance.now()
  const report = await syncProject(project, values.offline, values['dry-run'])

  if (values['dry-run']) writeStatusLines(report.lines)
  else writeProjectReport(report, started)
}
