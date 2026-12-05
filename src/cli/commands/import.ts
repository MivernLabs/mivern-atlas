import { escapeHidden } from '../../guidance/index.ts'
import { mark, toned, type OutputLine } from '../../output/index.ts'
import {
  importRules,
  scopedStep,
  type ProjectContext,
} from '../../project/index.ts'
import { visibleTerminalText, writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { writeStatusLines } from '../status.ts'

export function runImport(
  { values }: Invocation,
  project: ProjectContext,
): void {
  const folder = values.path
  const result = importRules(project, { folder, dryRun: !values.apply })

  if (values.json) {
    writeStdoutLine(JSON.stringify(result, null, 2))

    return
  }

  const lines: OutputLine[] = result.warnings.map(({ source, message }) =>
    toned('warning', [mark('path', shownPath(source)), '. ', message]),
  )

  for (const { source, destination, aliases, lines: ranges } of result.files) {
    const from = ranges.map(({ start, end }) =>
      start === end ? String(start) : `${start}-${end}`,
    )

    const location =
      from.length === 1 && ranges[0]?.start === ranges[0]?.end
        ? 'line'
        : 'lines'

    lines.push(
      toned(result.dryRun ? 'info' : 'success', [
        result.dryRun ? 'Would create ' : 'Created ',
        mark('path', shownPath(destination)),
        ' from ',
        mark('path', shownPath(source)),
        ` (${location} ${from.join(', ')}).`,
      ]),
    )

    if (aliases?.length)
      lines.push([
        '  Also reached through ',
        ...aliases.flatMap((alias, index) => [
          ...(index ? [', '] : []),
          mark('path', shownPath(alias)),
        ]),
        '.',
      ])
  }

  if (result.files.length === 0) lines.push('No authored instructions found.')
  else if (result.dryRun) {
    lines.push([
      'Run ',
      ...scopedStep(project, 'atlas import --apply', folder),
      ' to create the rule files.',
    ])
  } else {
    lines.push(
      'Review the new rules before removing the listed lines from the sources.',
    )
  }

  writeStatusLines(lines)
}

function shownPath(path: string): string {
  return escapeHidden(visibleTerminalText(path))
}
