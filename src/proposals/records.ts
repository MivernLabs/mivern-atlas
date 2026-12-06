import { join } from 'node:path'
import { AtlasError, isProgrammingError } from '../errors/index.ts'
import {
  atlasDirectory,
  proposalsFolder,
  readStateDirectory,
  readStateText,
  statForRead,
} from '../files/index.ts'
import { ruleDirectoryEntry, visiblePath } from '../guidance/index.ts'
import { scopedCommand } from '../output/index.ts'
import {
  projectPathLabel,
  scopeFlags,
  type ProjectContext,
} from '../project/index.ts'
import { proposalId, proposalRecord, type ProposalRecord } from './record.ts'

export type ProposalIssue = {
  readonly file: string
  readonly id: string
  readonly error: AtlasError
  readonly declinable: boolean
}

const declineHint = 'Decline this proposal by ID to remove the record.'

export function proposalDirectory(context: ProjectContext): string {
  const path = join(atlasDirectory(context.root), proposalsFolder)

  ruleDirectoryEntry(path, `.atlas/${proposalsFolder}`)

  return path
}

export function scanProposalRecords(context: ProjectContext): {
  records: ProposalRecord[]
  issues: ProposalIssue[]
} {
  const folder = proposalDirectory(context)
  const names = readStateDirectory(folder) ?? []
  const records: ProposalRecord[] = []
  const issues: ProposalIssue[] = []

  for (const name of names.sort()) {
    if (!name.endsWith('.json')) continue

    const id = proposalId.safeParse(name.slice(0, -5))

    if (!id.success) continue

    const path = join(folder, name)

    try {
      const record = readRecord(context, path, id.data)

      if (record) records.push(record)
    } catch (error) {
      if (!(error instanceof AtlasError) || error.code !== 'proposal-record')
        throw error

      issues.push({
        file: projectPathLabel(context, path),
        id: id.data,
        error,
        declinable: error.why === declineHint,
      })
    }
  }

  records.sort((a, b) => Date.parse(a.created) - Date.parse(b.created))

  return { records, issues }
}

export function requireRecord(
  context: ProjectContext,
  id: string,
): ProposalRecord {
  const valid = proposalId.safeParse(id)

  if (!valid.success) throw notFound(context, id)

  const path = join(proposalDirectory(context), `${id}.json`)
  const record = readRecord(context, path, id)

  if (!record) throw notFound(context, id)

  return record
}

export function proposalEntry(context: ProjectContext, id: string): string {
  if (!proposalId.safeParse(id).success) throw notFound(context, id)

  const path = join(proposalDirectory(context), `${id}.json`)

  if (!regularRecord(context, path)) throw notFound(context, id)

  return path
}

function regularRecord(context: ProjectContext, path: string): boolean {
  const entry = statForRead(path)

  if (!entry) return false
  if (!entry.isFile() || entry.nlink !== 1)
    throw recordError(
      context,
      path,
      'Use a regular file with a single link for a proposal record.',
    )

  return true
}

function readRecord(
  context: ProjectContext,
  path: string,
  id: string,
): ProposalRecord | undefined {
  try {
    if (!regularRecord(context, path)) return

    const raw = readStateText(path)

    if (raw === undefined) return

    const value: unknown = JSON.parse(raw)
    const result = proposalRecord.safeParse(value)

    if (
      result.success &&
      result.data.id === id &&
      result.data.scope === context.scope
    )
      return result.data
  } catch (error) {
    if (error instanceof AtlasError || isProgrammingError(error)) throw error
  }

  throw recordError(context, path, declineHint)
}

function recordError(
  context: ProjectContext,
  path: string,
  why: string,
): AtlasError {
  const file = visiblePath(projectPathLabel(context, path))

  return new AtlasError(
    'proposal-record',
    `Atlas could not read proposal record ${file}.`,
    { why },
  )
}

function notFound(context: ProjectContext, id: string): AtlasError {
  const list = scopedCommand('atlas rules proposals', scopeFlags(context))

  return new AtlasError(
    'proposal-not-found',
    `No pending proposal with ID ${visiblePath(id)}. Run ${list} to list IDs.`,
  )
}
