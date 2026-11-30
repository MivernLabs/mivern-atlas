import { join, basename } from 'node:path'
import { portablePath, type PathValue } from '../../files/index.ts'
import {
  type JournalKind,
  type SkillTransaction,
  transactionId,
  readTransaction,
  transactionPaths,
} from '../transactions.ts'
import { type SkillRoute, decodeRoute } from '../routes.ts'
import { type SkillScope } from '../state/index.ts'
import { type Recovery } from './recovery.ts'

export type OpenedJournal = {
  record: string
  transaction: SkillTransaction
  route: SkillRoute
  staging: string
}

// The checks sync makes on a journal record before it inspects the journal:
// its name, its folder, its route and the staging and backup paths that
// Atlas derives for that route. Doctor makes the same checks, so both stop
// on the same message. transaction is the record when the caller has read
// it already.
export function openJournal(
  root: PathValue,
  scope: SkillScope,
  entry: { record: string; kind: JournalKind },
  transaction?: SkillTransaction,
): OpenedJournal {
  const { record, kind } = entry
  const id = basename(record, '.json')

  if (!transactionId.test(id))
    throw new Error(
      `Invalid skill transaction name ${portablePath(record)}. Inspect it before running Atlas.`,
    )

  const read = transaction ?? readTransaction(record)

  if ((read.removal === true) !== (kind === 'removal'))
    throw new Error(
      `Skill transaction ${portablePath(record)} is in the wrong folder. Inspect it before running Atlas.`,
    )

  const route = decodeRoute(root, scope, read.name, read.route)
  const { staging, backup } = transactionPaths(root, scope, route, id, kind)

  if (
    join(root.resolved, read.staging) !== staging ||
    join(root.resolved, read.backup) !== backup
  ) {
    throw new Error(
      `Unexpected paths in skill transaction ${portablePath(record)}. Inspect it before running Atlas.`,
    )
  }

  return { record, transaction: read, route, staging }
}

// Sync restores at most one backup of a copy, so it stops on a journal that
// holds a backup of a copy that an earlier journal also holds one of.
export function checkBackups(
  prior: readonly Recovery[],
  recovery: Recovery,
): void {
  const { destination } = recovery.route

  if (!recovery.backup) return
  if (
    !prior.some((each) => each.backup && each.route.destination === destination)
  )
    return

  throw new Error(
    `Multiple interrupted backups exist for ${portablePath(destination)}. Restore the intended copy before running Atlas.`,
  )
}
