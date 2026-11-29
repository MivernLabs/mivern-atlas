import { writeProjectReport } from '../operation-report.ts'
import { type RunWithProgress } from '../../output/index.ts'
import { type Invocation } from '../arguments.ts'
import { usageError } from '../usage.ts'
import { type ProjectContext, addPack } from '../../project/index.ts'

export async function runAdd(
  { command, values, positionals }: Invocation,
  project: ProjectContext,
  started: number,
  progress: RunWithProgress,
): Promise<void> {
  const [, pack] = positionals

  if (pack === undefined) return usageError('Missing pack.', command)

  const report = await progress((onProgress) =>
    addPack({ ...project, onProgress }, pack, values.path),
  )

  writeProjectReport(report, started)
}
