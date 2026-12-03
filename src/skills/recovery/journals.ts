import { join, basename } from 'node:path'
import { type CommandScope } from '../../output/index.ts'
import { isAccessDenied, stat, type PathValue } from '../../files/index.ts'
import {
  type JournalKind,
  type SkillTransaction,
  transactionRecords,
  transactionId,
  readTransaction,
  transactionPaths,
} from '../transactions/index.ts'
import { type SkillRoute, decodeRoute } from '../routes.ts'
import { type SkillScope, type State, skillStateLabel } from '../state/index.ts'
import { checkBeforeRecovery } from './checks.ts'

// A journal record whose name, folder, route and paths passed sync's
// checks.
export type OpenedJournal = {
  record: string
  kind: JournalKind
  transaction: SkillTransaction
  route: SkillRoute
  staging: string
  backup: string
}

export type CheckedJournal = OpenedJournal & {
  // The staging folder came with a copy of the project or profile.
  copied: boolean
}

// Every journal of a scope that passes the checks sync makes before it plans
// recovery. A journal that fails one stops the command with its message.
// With only, the result holds just the journals of that skill and skips
// every other record, including one it cannot read.
export function readJournals(
  root: PathValue,
  command: CommandScope,
  state: Pick<State, 'installs' | 'pins'>,
  options: { only?: string } = {},
): CheckedJournal[] {
  const { scope } = command
  const { only } = options
  const journals: CheckedJournal[] = []

  for (const entry of transactionRecords(root, scope)) {
    const label = skillStateLabel(root, scope, entry.record)

    const own =
      only === undefined ? undefined : ownTransaction(entry.record, label, only)

    if (only !== undefined && own === undefined) continue

    const journal = openJournal(root, scope, entry, own)

    if (journal === undefined) continue

    const { copied } = checkBeforeRecovery(root, command, journal, state)

    journals.push({ ...journal, copied })
  }

  return journals
}

// The checks sync makes on a journal record before the checks of its
// staging folder: its name, its folder, its route and the staging and backup
// paths that Atlas derives for that route. Doctor makes them on each record
// with this function, so it reports the message that stops sync.
// transaction is the record when the caller has read it already.
export function openJournal(
  root: PathValue,
  scope: SkillScope,
  entry: { record: string; kind: JournalKind },
  transaction?: SkillTransaction,
): OpenedJournal | undefined {
  const { record, kind } = entry
  const id = basename(record, '.json')
  const label = skillStateLabel(root, scope, record)

  if (!transactionId.test(id)) {
    try {
      if (stat(record) === undefined) return
    } catch (error) {
      if (!isAccessDenied(error)) throw error
    }

    throw new Error(
      `Invalid skill transaction name ${label}. Inspect it before running Atlas.`,
    )
  }

  const read = transaction ?? readTransaction(record, label)

  if (read === undefined) return

  if ((read.removal === true) !== (kind === 'removal'))
    throw new Error(
      `Skill transaction ${label} is in the wrong folder. Inspect it before running Atlas.`,
    )

  const route = decodeRoute(root, scope, read.name, read.route)
  const { staging, backup } = transactionPaths(root, scope, route, id, kind)

  if (
    join(root.resolved, read.staging) !== staging ||
    join(root.resolved, read.backup) !== backup
  ) {
    throw new Error(
      `Unexpected paths in skill transaction ${label}. Inspect it before running Atlas.`,
    )
  }

  return { record, kind, transaction: read, route, staging, backup }
}

// The record when it is a readable journal of the named skill.
function ownTransaction(record: string, label: string, name: string) {
  try {
    const transaction = readTransaction(record, label)

    return transaction?.name === name ? transaction : undefined
  } catch {
    return undefined
  }
}
