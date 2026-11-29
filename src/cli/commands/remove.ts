import { writeProjectReport } from '../operation-report.ts'
import { type RunWithProgress } from '../../output/index.ts'
import { type Invocation } from '../arguments.ts'
import { type ProjectContext, removePack } from '../../project/index.ts'

export async function runRemove(
  { values, positionals }: Invocation,
  project: ProjectContext,
  started: number,
  progress: RunWithProgress,
): Promise<void> {
  const [, pack] = positionals

  const report = await progress((onProgress) =>
    removePack({ ...project, onProgress }, pack!, values.path),
  )

  writeProjectReport(report, started)
}
