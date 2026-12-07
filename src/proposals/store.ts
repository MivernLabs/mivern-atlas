import { randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { AtlasError } from '../errors/index.ts'
import { createFile, planStateIgnore, replaceFile } from '../files/index.ts'
import { guidanceLimits } from '../hosts/index.ts'
import { scopedCommand } from '../output/index.ts'
import {
  scopeFlags,
  type ProjectContext,
  withWriteLock,
} from '../project/index.ts'
import {
  proposalFields,
  type ProposalDraft,
  type ProposalRecord,
} from './record.ts'
import {
  proposalDirectory,
  proposalEntry,
  requireRecord,
  scanProposalRecords,
  type ProposalIssue,
} from './records.ts'
import { readTarget } from './target.ts'
import { describeProposal, proposalSummary, type ProposalView } from './view.ts'

export type StagedProposal = {
  readonly record: ProposalRecord
  readonly view: ProposalView
}

export function proposalCommand(
  context: ProjectContext,
  action: 'approve' | 'decline',
  id: string,
): string {
  return scopedCommand(`atlas rules ${action} ${id}`, scopeFlags(context))
}

export function stageProposal(
  context: ProjectContext,
  draft: ProposalDraft,
): Promise<StagedProposal> {
  checkContent(draft)

  if (!proposalFields.content.safeParse(draft.content).success)
    throw new AtlasError(
      'proposal-content',
      `Provide at most ${guidanceLimits.codex} characters including the final line ending, with no NUL characters.`,
    )

  return withWriteLock(context, async () => {
    const target = readTarget(context, draft)

    if (target.current?.equals(Buffer.from(draft.content)))
      throw new AtlasError(
        'proposal-unchanged',
        'The rule already has this content.',
      )

    const existing = scanProposalRecords(context).records.find(
      ({ path, file, base, content }) =>
        path === draft.path &&
        file === draft.file &&
        base === target.base &&
        content === draft.content,
    )

    const record: ProposalRecord = existing ?? {
      schema: 1,
      id: randomUUID(),
      scope: context.scope,
      ...draft,
      base: target.base,
      created: new Date().toISOString(),
    }

    const view = describeProposal(context, record, target)

    if (!existing) {
      planStateIgnore(context.root, context.scope === 'user')?.apply()
      const path = join(proposalDirectory(context), `${record.id}.json`)

      if (!createFile(path, JSON.stringify(record) + '\n'))
        throw new AtlasError(
          'proposal-record',
          'Atlas could not allocate a proposal ID.',
        )
    }

    return { record, view }
  })
}

export function pendingProposalIds(context: ProjectContext): string[] {
  return scanProposalRecords(context).records.map(({ id }) => id)
}

export function listProposals(context: ProjectContext): {
  proposals: ProposalView[]
  issues: ProposalIssue[]
} {
  const { records, issues } = scanProposalRecords(context)

  return {
    proposals: records.map((record) => pendingView(context, record)),
    issues,
  }
}

export function getProposal(
  context: ProjectContext,
  id: string,
): StagedProposal {
  const record = requireRecord(context, id)

  return { record, view: pendingView(context, record) }
}

export function previewProposal(
  context: ProjectContext,
  id: string,
): ProposalView {
  const record = requireRecord(context, id)
  checkContent(record)
  const target = readTarget(context, record)

  checkBase(context, record, target.base)

  return describeProposal(context, record, target)
}

export function approveProposal(
  context: ProjectContext,
  id: string,
): Promise<ProposalView> {
  return withWriteLock(context, async () => {
    const record = requireRecord(context, id)
    checkContent(record)
    const target = readTarget(context, record)

    checkBase(context, record, target.base)
    const view = describeProposal(context, record, target)

    if (record.base === null) {
      if (!createFile(target.path, record.content)) throw stale(context, id)
    } else {
      replaceFile(target.path, record.content, () => {
        const latest = readTarget(context, record)

        checkBase(context, record, latest.base)
      })
    }

    unlinkSync(proposalEntry(context, id))

    return view
  })
}

export function declineProposal(
  context: ProjectContext,
  id: string,
): Promise<void> {
  return withWriteLock(context, async () => {
    unlinkSync(proposalEntry(context, id))
  })
}

function checkContent({ content }: ProposalDraft): void {
  if (content.trim() === '')
    throw new AtlasError(
      'proposal-empty',
      'Provide rule content with at least one non-whitespace character.',
    )
}

function pendingView(
  context: ProjectContext,
  record: ProposalRecord,
): ProposalView {
  try {
    return describeProposal(context, record, readTarget(context, record))
  } catch (error) {
    if (!(error instanceof AtlasError) || error.code !== 'proposal-target')
      throw error

    return { ...proposalSummary(context, record), diff: '', stale: true }
  }
}

function checkBase(
  context: ProjectContext,
  record: ProposalRecord,
  base: string | null,
): void {
  if (base !== record.base) throw stale(context, record.id)
}

function stale(context: ProjectContext, id: string): AtlasError {
  const decline = proposalCommand(context, 'decline', id)

  return new AtlasError(
    'proposal-stale',
    `The rule changed after staging. Run ${decline} and ask for a new proposal.`,
  )
}
