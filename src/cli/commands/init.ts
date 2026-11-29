import { writeProjectReport, writeVersionBrand } from '../brand.ts'
import { type Invocation } from '../arguments.ts'
import { type ProjectContext, initProject } from '../../project/index.ts'

export async function runInit(
  _invocation: Invocation,
  project: ProjectContext,
): Promise<void> {
  const started = performance.now()
  const report = await initProject(project)

  if (report.createdManifest) writeVersionBrand()

  writeProjectReport(report, started)
}
