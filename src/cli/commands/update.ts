import { writeProjectReport } from '../operation-report.ts'
import { type RunWithProgress } from '../../output/index.ts'
import { type Invocation } from '../arguments.ts'
import { type ProjectContext, updatePacks } from '../../project/index.ts'

export async function runUpdate(
  _invocation: Invocation,
  project: ProjectContext,
  started: number,
  progress: RunWithProgress,
): Promise<void> {
  const report = await progress((onProgress) =>
    updatePacks({ ...project, onProgress }),
  )

  writeProjectReport(report, started)
}
