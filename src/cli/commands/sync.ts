import { writeProjectReport } from '../operation-report.ts'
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

  if (values['dry-run']) writeStatusLines(report.lines)
  else writeProjectReport(report, started)
}
