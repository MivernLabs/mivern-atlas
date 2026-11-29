import { writeBanner } from '../banner.ts'
import { writeProjectReport } from '../operation-report.ts'
import { type Invocation } from '../arguments.ts'
import { type ProjectContext, initProject } from '../../project/index.ts'

export async function runInit(
  _invocation: Invocation,
  project: ProjectContext,
  started: number,
): Promise<void> {
  const report = await initProject(project)

  if (report.createdManifest) writeBanner('stderr')

  writeProjectReport(report, started)
}
