import { AtlasError } from '../errors/index.ts'
import { decodeStateText } from '../files/index.ts'
import { unifiedDiff, visiblePath } from '../guidance/index.ts'
import { type ProjectContext } from '../project/context.ts'
import { type ProposalRecord } from './record.ts'
import { proposalFile, type readTarget } from './target.ts'

export type ProposalView = {
  readonly id: string
  readonly file: string
  readonly reason: string
  readonly age: number
  readonly diff: string
  readonly stale: boolean
}

export function proposalSummary(
  context: ProjectContext,
  record: ProposalRecord,
): Omit<ProposalView, 'diff' | 'stale'> {
  return {
    id: record.id,
    file: proposalFile(context, record),
    reason: record.reason,
    age: Math.max(
      0,
      Math.floor((Date.now() - Date.parse(record.created)) / 1000),
    ),
  }
}

export function describeProposal(
  context: ProjectContext,
  record: ProposalRecord,
  target: ReturnType<typeof readTarget>,
): ProposalView {
  const fields = proposalSummary(context, record)
  const file = visiblePath(fields.file)
  const oldFile = target.current === undefined ? '/dev/null' : file

  const before =
    target.current === undefined
      ? ''
      : decodeStateText(
          target.current,
          target.path,
          () =>
            new AtlasError(
              'proposal-target',
              `Save ${file} as UTF-8 before proposing a change.`,
            ),
        )

  const diff =
    unifiedDiff(oldFile, file, before, record.content, {
      context: 3,
      stripTrailingCr: false,
    }) ?? `--- ${oldFile}\n+++ ${file}`

  return { ...fields, diff, stale: target.base !== record.base }
}
