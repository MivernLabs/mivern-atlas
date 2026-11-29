import { writeProjectReport } from '../operation-report.ts'
import { type RunWithProgress } from '../../output/index.ts'
import { type Invocation } from '../arguments.ts'
import { choosePacksToAdd } from '../pickers/add.ts'
import { type ProjectContext, addPacks } from '../../project/index.ts'

export async function runAdd(
  invocation: Invocation,
  project: ProjectContext,
  started: number,
  progress: RunWithProgress,
  signal: AbortSignal,
): Promise<void> {
  const { positionals, values } = invocation

  const packs =
    positionals.length > 1
      ? positionals.slice(1)
      : await choosePacksToAdd(invocation, project, progress, signal)

  if (!packs?.length) return

  const report = await progress((onProgress) =>
    addPacks({ ...project, onProgress }, packs, values.path),
  )

  writeProjectReport(report, started)
}
