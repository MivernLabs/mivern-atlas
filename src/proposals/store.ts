import { randomUUID } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { AtlasError } from '../errors/index.ts'
import {
  atlasDirectory,
  createFile,
  planStateIgnore,
  proposalsFolder,
  readStateDirectory,
  readStateText,
  replaceFile,
} from '../files/index.ts'
import { ruleDirectoryEntry, visiblePath } from '../guidance/index.ts'
import { scopedCommand } from '../output/index.ts'
import { scopeFlags, type ProjectContext } from '../project/context.ts'
import { withWriteLock } from '../project/write-lock.ts'
import {
  proposalId,
  proposalRecord,
  type ProposalDraft,
  type ProposalRecord,
} from './record.ts'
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
  return withWriteLock(context, async () => {
    const target = readTarget(context, draft)

    if (target.current?.equals(Buffer.from(draft.content)))
      throw new AtlasError(
        'proposal-unchanged',
        'The rule already has this content.',
      )

    const existing = records(context).find(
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
      const path = join(directory(context), `${record.id}.json`)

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
  return records(context).map(({ id }) => id)
}

export function listProposals(context: ProjectContext): ProposalView[] {
  return records(context).map((record) => pendingView(context, record))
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
  const target = readTarget(context, record)

  checkBase(context, record, target.base)

  return describeProposal(context, record, target)
}

export function approveProposal(
  context: ProjectContext,
  id: string,
): Promise<void> {
  return withWriteLock(context, async () => {
    const record = requireRecord(context, id)
    const target = readTarget(context, record)

    checkBase(context, record, target.base)

    if (record.base === null) {
      if (!createFile(target.path, record.content)) throw stale(context, id)
    } else {
      replaceFile(target.path, record.content, () => {
        const latest = readTarget(context, record)

        checkBase(context, record, latest.base)
      })
    }

    unlinkSync(join(directory(context), `${id}.json`))
  })
}

export function declineProposal(
  context: ProjectContext,
  id: string,
): Promise<void> {
  return withWriteLock(context, async () => {
    const record = requireRecord(context, id)

    unlinkSync(join(directory(context), `${record.id}.json`))
  })
}

function directory(context: ProjectContext): string {
  const path = join(atlasDirectory(context.root), proposalsFolder)

  ruleDirectoryEntry(path, `.atlas/${proposalsFolder}`)

  return path
}

function records(context: ProjectContext): ProposalRecord[] {
  const folder = directory(context)
  const names = readStateDirectory(folder) ?? []

  return names.sort().flatMap((name) => {
    if (!name.endsWith('.json')) return []

    const id = proposalId.safeParse(name.slice(0, -5))
    const record = id.success ? readRecord(context, folder, id.data) : undefined

    return record ? [record] : []
  })
}

function requireRecord(context: ProjectContext, id: string): ProposalRecord {
  const valid = proposalId.safeParse(id)

  const record = valid.success
    ? readRecord(context, directory(context), valid.data)
    : undefined

  if (record) return record

  const list = scopedCommand('atlas rules proposals', scopeFlags(context))

  throw new AtlasError(
    'proposal-not-found',
    `No pending proposal with ID ${visiblePath(id)}. Run ${list} to list IDs.`,
  )
}

function readRecord(
  context: ProjectContext,
  folder: string,
  id: string,
): ProposalRecord | undefined {
  const error = () =>
    new AtlasError(
      'proposal-record',
      `Atlas could not read proposal ${id}. Inspect its record in the proposals directory.`,
    )

  const raw = readStateText(join(folder, `${id}.json`), error)

  if (raw === undefined) return

  let value: unknown

  try {
    value = JSON.parse(raw)
  } catch {
    throw error()
  }

  const result = proposalRecord.safeParse(value)

  if (
    !result.success ||
    result.data.id !== id ||
    result.data.scope !== context.scope
  )
    throw error()

  return result.data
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
