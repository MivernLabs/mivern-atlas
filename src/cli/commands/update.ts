import { runInteractiveUpdate } from '../pickers/update.ts'
import { writeProjectReport } from '../operation-report.ts'
import { writeStatusLines } from '../status.ts'
import { usageError } from '../usage.ts'
import { mark, toned, type RunWithProgress } from '../../output/index.ts'
import { writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import {
  type ProjectContext,
  updatePacks,
  previewPackUpdates,
  packUpdateLines,
  disabledChangesJson,
  versionBump,
} from '../../project/index.ts'

export async function runUpdate(
  invocation: Invocation,
  project: ProjectContext,
  started: number,
  progress: RunWithProgress,
  signal: AbortSignal,
): Promise<void> {
  const { command, values, positionals } = invocation

  if (values.interactive)
    return runInteractiveUpdate(invocation, project, started, progress, signal)

  const dryRun = values['dry-run']

  if (values.json && !dryRun)
    return usageError('--json requires --dry-run for atlas update.', command, {
      next: [['Run ', mark('command', 'atlas update --dry-run --json'), '.']],
    })

  const options = { names: positionals.slice(1), folder: values.path }

  if (dryRun) {
    const updates = await progress((onProgress) =>
      previewPackUpdates({ ...project, onProgress }, options),
    )

    if (values.json) {
      const rows = updates.map(({ before, after, folder, disabled }) => ({
        name: before.name,
        scope: folder ?? null,
        from: before.version,
        to: after.version,
        bump: versionBump(before.version, after.version),
        ...(disabled === undefined
          ? {}
          : { disabled: disabledChangesJson(disabled) }),
      }))

      writeStdoutLine(JSON.stringify(rows, null, 2))
    } else {
      const count = updates.filter(
        ({ before, after }) => before.version !== after.version,
      ).length

      const summary =
        count > 0
          ? `Would update ${count} pack ${count === 1 ? 'pin' : 'pins'}.`
          : 'Checked pack pins are current in the configured sources.'

      writeStatusLines([
        toned('info', summary),
        ...packUpdateLines(updates, { showDisabled: true }),
      ])
    }

    return
  }

  const report = await progress((onProgress) =>
    updatePacks({ ...project, onProgress }, options),
  )

  writeProjectReport(report, started)
}
