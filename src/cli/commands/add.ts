import { writeProjectReport } from '../operation-report.ts'
import { type RunWithProgress } from '../../output/index.ts'
import { type Invocation } from '../arguments.ts'
import { usageError } from '../usage.ts'
import { type ProjectContext, addPacks } from '../../project/index.ts'

export async function runAdd(
  { command, values, positionals }: Invocation,
  project: ProjectContext,
  started: number,
  progress: RunWithProgress,
): Promise<void> {
  const [, ...packs] = positionals

  if (packs.length === 0) return usageError('Missing pack.', command)

  const report = await progress((onProgress) =>
    addPacks({ ...project, onProgress }, packs, values.path),
  )

  writeProjectReport(report, started)
}
