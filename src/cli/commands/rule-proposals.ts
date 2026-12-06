import { visiblePath } from '../../guidance/index.ts'
import {
  mark,
  quantity,
  toned,
  type RunWithProgress,
} from '../../output/index.ts'
import { syncRuleGuidance, type ProjectContext } from '../../project/index.ts'
import {
  approveProposal,
  declineProposal,
  listProposals,
  previewProposal,
} from '../../proposals/index.ts'
import { createStyle, writeStdoutLine } from '../../terminal/index.ts'
import { type Invocation } from '../arguments.ts'
import { writeStatusLines } from '../status.ts'

type ProposalAction = 'proposals' | 'approve' | 'decline'

export async function runRuleProposals(
  action: ProposalAction,
  invocation: Invocation,
  options: {
    project: ProjectContext
    progress: RunWithProgress
    signal: AbortSignal
  },
): Promise<void> {
  const { project, progress, signal } = options
  const { positionals, values } = invocation
  const [, , id = ''] = positionals
  const json = values.json

  signal.throwIfAborted()

  if (action === 'proposals') {
    const { proposals, issues } = listProposals(project)

    writeStatusLines(
      issues.map(({ error }) =>
        toned('warning', [`[${error.code}] ${error.message}`]),
      ),
    )

    if (json) writeStdoutLine(JSON.stringify({ schema: 1, proposals }))
    else if (proposals.length === 0)
      writeStdoutLine('No pending rule proposals.')
    else {
      for (const proposal of proposals) {
        writeStatusLines([
          [
            mark('path', visiblePath(proposal.file)),
            '  ',
            mark('hint', ago(proposal.age)),
            ...(proposal.stale ? ['  ', mark('hint', 'stale')] : []),
          ],
          ['  ', mark('command', proposal.id)],
          ['  ', visiblePath(proposal.reason)],
        ])

        printDiff(proposal.diff, 8)
        writeStdoutLine('')
      }
    }

    return
  }

  if (action === 'decline') {
    await declineProposal(project, id)

    if (json)
      writeStdoutLine(JSON.stringify({ schema: 1, status: 'declined', id }))
    else
      writeStatusLines([
        toned('success', [mark('verb', 'Declined'), ' ', id, '.']),
      ])

    return
  }

  if (values['dry-run']) {
    const proposal = previewProposal(project, id)

    if (json)
      writeStdoutLine(
        JSON.stringify({
          schema: 1,
          status: 'pending',
          dryRun: true,
          ...proposal,
        }),
      )
    else {
      printDiff(proposal.diff)
      writeStatusLines([toned('info', 'Dry run. Atlas wrote no files.')])
    }

    return
  }

  const view = await approveProposal(project, id)

  if (!json) {
    printDiff(view.diff)

    writeStatusLines([
      toned('success', [
        mark('verb', 'Approved'),
        ' ',
        mark('path', visiblePath(view.file)),
        '.',
      ]),
    ])
  }

  let lines: Awaited<ReturnType<typeof syncRuleGuidance>>

  try {
    lines = await progress((onProgress) =>
      syncRuleGuidance({ ...project, onProgress }, signal),
    )
  } catch (error) {
    if (json)
      writeStdoutLine(
        JSON.stringify({
          schema: 1,
          status: 'approved',
          synced: false,
          ...view,
        }),
      )

    throw error
  }

  if (json)
    writeStdoutLine(
      JSON.stringify({ schema: 1, status: 'approved', synced: true, ...view }),
    )

  writeStatusLines(
    json
      ? lines.filter(
          (line) =>
            typeof line !== 'string' &&
            'tone' in line &&
            line.tone === 'warning',
        )
      : lines,
  )
}

function ago(seconds: number): string {
  if (seconds < 60) return `${quantity(seconds, 'second')} ago`
  if (seconds < 3600)
    return `${quantity(Math.floor(seconds / 60), 'minute')} ago`
  if (seconds < 86400)
    return `${quantity(Math.floor(seconds / 3600), 'hour')} ago`

  return `${quantity(Math.floor(seconds / 86400), 'day')} ago`
}

function printDiff(diff: string, limit = Infinity): void {
  if (!diff) return

  const style = createStyle(process.stdout)
  const lines = diff.split('\n')

  for (const line of lines.slice(0, limit)) {
    if (line.startsWith('--- ') || line.startsWith('+++ ')) {
      writeStdoutLine(style.path(line))
    } else if (line.startsWith('+')) {
      writeStdoutLine(style.success(line))
    } else if (line.startsWith('-')) {
      writeStdoutLine(style.error(line))
    } else if (line.startsWith('@@')) {
      writeStdoutLine(style.accent(line))
    } else {
      writeStdoutLine(line)
    }
  }

  if (lines.length > limit)
    writeStdoutLine(
      style.hint(
        `  ${quantity(lines.length - limit, 'more line')}. Use --json for the full diff.`,
      ),
    )
}
