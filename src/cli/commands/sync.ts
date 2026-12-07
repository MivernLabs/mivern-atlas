import { inside, pathValue } from '../../files/index.ts'
import { writeProjectReport, writeReportFailure } from '../operation-report.ts'
import { writeErrorLines, writeStatusLines } from '../status.ts'
import { mark, toned, type RunWithProgress } from '../../output/index.ts'
import { writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { usageError } from '../usage.ts'
import {
  type ProjectContext,
  hostBudgetMessage,
  hostBudgetSteps,
  projectPathLabel,
  scopedStep,
  syncProject,
} from '../../project/index.ts'
import { visiblePath } from '../../guidance/index.ts'
import { textDiff } from './sync-diff.ts'

export async function runSync(
  { values, command }: Invocation,
  project: ProjectContext,
  started: number,
  progress: RunWithProgress,
  signal: AbortSignal,
): Promise<void> {
  const {
    check,
    diff,
    json,
    offline,
    'dry-run': dryRun,
    'diff-text': includeText,
  } = values

  if (includeText && !diff)
    return usageError('--diff-text requires --diff.', command)

  if (dryRun && (check || diff))
    return usageError('Remove --dry-run when using --check or --diff.', command)

  const preview = dryRun || check || diff

  if (json && !preview)
    return usageError(
      '--json requires --dry-run, --check or --diff for atlas sync.',
      command,
    )

  const report = await progress((onProgress) =>
    syncProject({ ...project, onProgress }, offline, preview, signal),
  )

  const budgets = report.budgets ?? []

  const budgetWarnings = budgets
    .filter(
      ({ over, status, diagnostics }) =>
        over || status !== 'measured' || diagnostics.length > 0,
    )
    .map((budget) =>
      toned('warning', [
        ...hostBudgetMessage(budget, 'sync'),
        ...hostBudgetSteps(project, budget).flatMap((step) => [
          '\n  ',
          ...step,
        ]),
      ]),
    )

  const lines = [...report.lines, ...budgetWarnings]

  if (!preview) return writeProjectReport({ ...report, lines }, started)

  if (dryRun && !json) {
    writeStatusLines(lines)
    writeReportFailure(report)

    return
  }

  const root = pathValue(project.root).resolved

  const changes = (report.changes ?? []).map((change) => {
    const context = inside(project.root, change.path)
      ? project
      : { ...project, root }

    const path = projectPathLabel(context, change.path)
    const patch = includeText ? textDiff(visiblePath(path), change) : undefined

    return {
      path,
      action: change.action,
      ...(patch === undefined ? {} : { diff: patch }),
    }
  })

  changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const pending = changes.length > 0

  // Text output prints MCP warnings beside their results below.
  const mcpLines = new Set(json ? [] : report.mcpLines)

  writeStatusLines(
    (json ? report.lines : lines).filter(
      (line) =>
        typeof line !== 'string' &&
        'tone' in line &&
        line.tone === 'warning' &&
        !mcpLines.has(line),
    ),
  )

  if (json) {
    if (report.notice) writeErrorLines([report.notice])

    const status = report.failure ? 'failed' : pending ? 'pending' : 'clean'

    writeStdoutLine(
      JSON.stringify(
        {
          status,
          changes,
          budgets: budgets.map(
            ({
              overageLevel: _overageLevel,
              rulesRecovery: _rulesRecovery,
              ...budget
            }) => budget,
          ),
          ...(report.mcp && { mcp: report.mcp }),
        },
        null,
        2,
      ),
    )
  } else {
    if (report.notice) writeStatusLines([report.notice])
    if (report.mcpLines) writeStatusLines(report.mcpLines)

    if (diff) {
      for (const { path, action, diff: patch } of changes) {
        writeStatusLines([
          [mark('verb', action), '  ', mark('path', visiblePath(path))],
        ])

        if (patch) writeStdoutLine(patch)
      }
    }

    if (!report.failure && (pending || !report.notice)) {
      const count = `${changes.length} file${changes.length === 1 ? '' : 's'}`

      writeStatusLines([
        pending
          ? toned('info', [
              `Sync would change ${count}. Run `,
              ...scopedStep(project, 'atlas sync'),
              ' to apply the changes.',
            ])
          : toned('success', 'Sync is up to date.'),
      ])
    }
  }

  if (!writeReportFailure(report) && check && pending) process.exitCode = 3
}
