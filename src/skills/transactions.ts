import { join, dirname, basename } from 'node:path'
import { rmSync } from 'node:fs'
import {
  portablePath,
  type PathValue,
  atlasDirectory,
  skillJournalFolders,
  writePath,
  stat,
  readStateText,
  readStateDirectory,
  checkStateReadAccess,
} from '../files/index.ts'
import { record as isRecord } from '../json/index.ts'
import {
  type InstallPath,
  type SkillScope,
  installPath,
  statePath,
  maxFiles,
  skillStateLabel,
} from './state/index.ts'
import { type Tree, validTree } from './transaction-tree.ts'
import { type SkillRoute } from './routes.ts'
import { type Recovery } from './recovery/index.ts'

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

// What a removal journal records about the copy it names, so that recovery
// repeats the checks skill remove made.
export type RemovalOwnership = {
  source: string
  revision?: string
  sha256: string
  cache?: string
  legacySource?: string
  catalogRoot?: string
}

export type SkillTransaction = {
  name: string
  route: InstallPath
  staging: string
  backup: string
  // Whether the install started as an update. Older journals omit it.
  updating?: boolean
  identity?: string
  // The files an install writes into its staging folder, saved with the
  // staging identity, so recovery can discard an unfinished staged copy.
  files?: string[]
  previous?: Tree
  // The update replaces files inside an adopted folder instead of replacing
  // the folder, so the folder stays the user's.
  inPlace?: true
  // An in-place update records here, before it deletes each entry the new
  // version drops, that entry's place in its deletion order. Recovery then
  // tells the update's deletions from the user's.
  deleting?: number
  cleaning?: true
  removal?: true
  ownership?: RemovalOwnership
  publication?: {
    tree: Tree
    source: string
    sha256: string
    revision?: string
    adopted: boolean
  }
  adoption?: { tree: Tree; source: string; sha256: string; revision?: string }
}

export type Journal = { record: string; transaction: SkillTransaction }

export function unexpectedTransactionContent({
  record,
  staging,
  route,
}: Pick<Journal, 'record'> & { staging: string; route: SkillRoute }): Error {
  return new Error(
    `Unexpected or modified content in skill transaction ${portablePath(record)}. Atlas keeps the journal. Inspect ${portablePath(staging)} and ${portablePath(route.destination)} for manual recovery.`,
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

function invalidTransaction(label: string, cause?: unknown) {
  return new Error(
    `Cannot verify skill transaction record ${label}. Inspect it before running Atlas.`,
    { cause },
  )
}

export function readTransaction(
  file: string,
  label: string,
): SkillTransaction | undefined {
  const text = readStateText(
    file,
    (cause) => invalidTransaction(label, cause),
    label,
  )

  if (text === undefined) return

  let data: unknown

  try {
    data = JSON.parse(text)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    // A syntax error leaves data undefined so the shape check below names the file.
  }

  if (
    !isRecord(data) ||
    typeof data.name !== 'string' ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(data.name) ||
    !installPath(data.route) ||
    !statePath(data.staging) ||
    !statePath(data.backup) ||
    (data.updating !== undefined && typeof data.updating !== 'boolean') ||
    (data.updating === true && data.adoption !== undefined) ||
    (data.updating === true &&
      data.publication !== undefined &&
      data.previous === undefined) ||
    (data.updating === false && data.previous !== undefined) ||
    (data.identity !== undefined && typeof data.identity !== 'string') ||
    (data.files !== undefined && !plannedFiles(data.files)) ||
    (data.previous !== undefined && !validTree(data.previous)) ||
    (data.inPlace !== undefined &&
      (data.inPlace !== true ||
        data.publication === undefined ||
        !validTree(data.previous))) ||
    (data.deleting !== undefined &&
      (typeof data.deleting !== 'number' ||
        !Number.isSafeInteger(data.deleting) ||
        data.deleting < 0 ||
        data.inPlace !== true)) ||
    (data.cleaning !== undefined && data.cleaning !== true) ||
    (data.removal !== undefined &&
      (data.removal !== true ||
        !validTree(data.previous) ||
        !removalOwnership(data.ownership) ||
        data.publication !== undefined ||
        data.adoption !== undefined ||
        data.updating !== undefined)) ||
    (data.removal === undefined && data.ownership !== undefined) ||
    (data.publication !== undefined &&
      (!isRecord(data.publication) ||
        typeof data.publication.adopted !== 'boolean' ||
        !validCopy(data.publication))) ||
    (data.adoption !== undefined &&
      (!isRecord(data.adoption) || !validCopy(data.adoption)))
  ) {
    throw invalidTransaction(label)
  }

  return data as SkillTransaction
}

function validCopy(copy: Record<string, unknown>): boolean {
  return (
    validTree(copy.tree) &&
    typeof copy.source === 'string' &&
    typeof copy.sha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(copy.sha256) &&
    optionalText(copy.revision)
  )
}

function optionalText(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && value.length > 0)
}

function plannedFiles(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= maxFiles + 1 &&
    new Set(value).size === value.length &&
    value.every(statePath)
  )
}

function removalOwnership(value: unknown): value is RemovalOwnership {
  return (
    isRecord(value) &&
    typeof value.source === 'string' &&
    value.source.length > 0 &&
    typeof value.sha256 === 'string' &&
    /^[a-f0-9]{64}$/.test(value.sha256) &&
    (value.cache === undefined ||
      (typeof value.cache === 'string' &&
        /^[a-f0-9]{64}$/.test(value.cache))) &&
    optionalText(value.revision) &&
    optionalText(value.legacySource) &&
    optionalText(value.catalogRoot)
  )
}

// Every journal of a scope, install journals first.
export function transactionRecords(
  root: PathValue,
  scope: SkillScope,
): { record: string; kind: JournalKind }[] {
  return (['install', 'removal'] as const).flatMap((kind) => {
    const directory = transactionDirectory(root, scope, kind)

    if (!stat(directory)) return []

    return (readStateDirectory(directory) ?? [])
      .filter((name) => name.endsWith('.json'))
      .map((name) => ({ record: join(directory, name), kind }))
  })
}

// Refuse an unreadable record before sync takes locks. Recovery reads and
// checks each record again under the locks before it changes anything.
export function checkJournalReadAccess(
  root: PathValue,
  scope: SkillScope,
): void {
  for (const { record } of transactionRecords(root, scope)) {
    if (transactionId.test(basename(record, '.json')))
      checkStateReadAccess(record)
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
