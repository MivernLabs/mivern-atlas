import { writeProjectReport, writeReportFailure } from '../operation-report.ts'
import { writeStatusLines } from '../status.ts'
import { type RunWithProgress } from '../../output/index.ts'
import { type Invocation } from '../arguments.ts'
import { type ProjectContext, syncProject } from '../../project/index.ts'

export async function runSync(
  { values }: Invocation,
  project: ProjectContext,
  started: number,
  progress: RunWithProgress,
): Promise<void> {
  const report = await progress((onProgress) =>
    syncProject({ ...project, onProgress }, values.offline, values['dry-run']),
  )

  if (!values['dry-run']) {
    writeProjectReport(report, started)

    return
  }

  writeStatusLines(report.lines)
  writeReportFailure(report)
}
