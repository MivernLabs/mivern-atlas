import { join, dirname, basename } from 'node:path'
import { rmSync } from 'node:fs'
import { scopedCommand } from '../../output/index.ts'
import { isProgrammingError } from '../../errors/index.ts'
import {
  portablePath,
  type PathValue,
  atlasDirectory,
  skillJournalFolders,
  writePath,
  replaceFile,
  stat,
  readStateDirectory,
  checkStateReadAccess,
} from '../../files/index.ts'
import { type SkillScope, skillStateLabel } from '../state/index.ts'
import { type SkillRoute } from '../routes.ts'
import { type Recovery } from '../recovery/index.ts'
import { readTransaction, type SkillTransaction } from './record.ts'
import { type TransactionEntry } from './tree.ts'

export const stagingPrefix = '.atlas-staging-'

export const legacyStagingPrefix = '.atlas-skill-'

export const transactionId =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/

// The record id that a staging folder's name ends in, in lower case. Atlas
// writes record ids in lower case, and the user can rename a staging folder
// in another case. A folder that matches a record by id only loses its
// delete command, so matching more folders is safe.
export function recordId(folder: string): string {
  const name = basename(folder)

  return name.slice(name.lastIndexOf('.') + 1).toLowerCase()
}

export type Journal = { record: string; transaction: SkillTransaction }

export function unexpectedTransactionContent(
  {
    record,
    staging,
    route,
  }: Pick<Journal, 'record'> & { staging: string; route: SkillRoute },
  flags: string | undefined,
  paths: readonly TransactionEntry[],
): Error {
  const unique = [
    ...new Set(
      paths.map((entry) =>
        typeof entry === 'string'
          ? portablePath(entry)
          : `${portablePath(entry.missing)} (missing)`,
      ),
    ),
  ]

  const names = unique.slice(0, 3).join(', ')
  const check = unique.length === 1 ? 'Check this entry' : 'Check these entries'
  const extra = unique.length > 3 ? ` and ${unique.length - 3} more` : ''

  return new Error(
    `Unexpected or modified content in skill transaction ${portablePath(record)}. ${check}: ${names}${extra}. Atlas keeps the journal. Inspect ${portablePath(staging)} and ${portablePath(route.destination)} for manual recovery. Then run ${scopedCommand('atlas sync', flags)}.`,
  )
}

// Install journals live in skill-transactions. Removal journals live in
// skill-removals, which Atlas 0.2.0 does not read, so its sync cannot take a
// removal for an install and drop it.
export type JournalKind = 'install' | 'removal'

function transactionDirectory(
  root: PathValue,
  scope: SkillScope,
  kind: JournalKind,
) {
  const state = atlasDirectory(root.resolved)
  const path = join(state, skillJournalFolders[kind])
  writePath(root, path, false)

  const entry = stat(path)

  if (entry && !entry.isDirectory())
    throw new Error(
      `${skillStateLabel(root, scope, path)} must be a real directory.`,
    )

  return path
}

export function transactionPaths(
  root: PathValue,
  scope: SkillScope,
  route: SkillRoute,
  id: string,
  kind: JournalKind = 'install',
) {
  const directory = transactionDirectory(root, scope, kind)

  const staging = join(
    dirname(route.destination),
    `${stagingPrefix}${basename(route.destination)}.${id}`,
  )

  return {
    record: join(directory, `${id}.json`),
    staging,
    backup: join(staging, 'previous'),
  }
}

// Every journal of a scope, install journals first.
export function transactionRecords(
  root: PathValue,
  scope: SkillScope,
): { record: string; kind: JournalKind }[] {
  return (['install', 'removal'] as const).flatMap((kind) =>
    kindRecords(transactionDirectory(root, scope, kind), kind),
  )
}

function kindRecords(
  directory: string,
  kind: JournalKind,
): { record: string; kind: JournalKind }[] {
  if (!stat(directory)) return []

  return (readStateDirectory(directory) ?? [])
    .filter((name) => name.endsWith('.json'))
    .map((name) => ({ record: join(directory, name), kind }))
}

// Refuse an unreadable record before sync takes locks. Recovery reads and
// checks each record again under the locks before it changes anything.
export function checkJournalReadAccess(
  root: PathValue,
  scope: SkillScope,
): void {
  const failure = journalAccessFailure(root, scope)

  if (failure !== undefined) throw failure.error
}

// The first journal folder or record that sync cannot read, with the error
// sync stops on. Doctor names the path.
export function journalAccessFailure(
  root: PathValue,
  scope: SkillScope,
): { path: string; error: unknown } | undefined {
  const records: string[] = []

  // Sync lists both folders before it checks any record.
  for (const kind of ['install', 'removal'] as const) {
    const folder = skillJournalFolders[kind]

    try {
      const directory = transactionDirectory(root, scope, kind)
      records.push(...kindRecords(directory, kind).map(({ record }) => record))
    } catch (error) {
      if (isProgrammingError(error)) throw error

      return { path: join(root.resolved, '.atlas', folder), error }
    }
  }

  for (const record of records) {
    if (!transactionId.test(basename(record, '.json'))) continue

    try {
      checkStateReadAccess(record)
    } catch (error) {
      if (isProgrammingError(error)) throw error

      return { path: record, error }
    }
  }
}

export function checkJournal(
  root: PathValue,
  scope: SkillScope,
  { record, transaction }: Journal,
): string {
  const path = writePath(root, record, false)

  const label = skillStateLabel(root, scope, path)
  const current = readTransaction(path, label)

  if (JSON.stringify(current) !== JSON.stringify(transaction)) {
    throw new Error(
      `Skill transaction ${label} changed. Inspect it before running Atlas.`,
    )
  }

  return path
}

// Once an empty copied folder is gone, its identity can no longer show
// that the journal came from a copy. Drop its ownership claim before rmdir
// so an interruption still leaves a journal that only discards staging.
export function forgetCopiedStaging(
  root: PathValue,
  scope: SkillScope,
  entry: Journal,
): Journal {
  const { record, transaction } = entry
  const { name, route, staging, backup } = transaction

  const unstarted: SkillTransaction = transaction.removal
    ? { ...transaction, identity: undefined }
    : { name, route, staging, backup, updating: false }

  replaceFile(
    checkJournal(root, scope, entry),
    JSON.stringify(unstarted) + '\n',
  )

  return { record, transaction: unstarted }
}

export function removeJournal(
  root: PathValue,
  scope: SkillScope,
  entry: Journal,
): void {
  rmSync(checkJournal(root, scope, entry))
}

export function finishTransactions(
  root: PathValue,
  scope: SkillScope,
  completed: Journal[],
  recoveries: Recovery[],
): void {
  for (const entry of recoveries) {
    if (entry.published || entry.adopted) completed.push(entry)
  }

  for (const journal of completed) removeJournal(root, scope, journal)
}
