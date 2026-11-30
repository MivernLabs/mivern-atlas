import { join, basename } from 'node:path'
import { portablePath, type PathValue } from '../../files/index.ts'
import {
  type JournalKind,
  type SkillTransaction,
  transactionRecords,
  transactionId,
  readTransaction,
  transactionPaths,
} from '../transactions.ts'
import { type SkillRoute, decodeRoute } from '../routes.ts'
import { type SkillScope } from '../state/index.ts'
import { checkBeforeRecovery } from './checks.ts'

export type CheckedJournal = {
  record: string
  kind: JournalKind
  transaction: SkillTransaction
  route: SkillRoute
  staging: string
  backup: string
  // The staging folder came with a copy of the project or profile.
  copied: boolean
}

// Every journal of a scope that passes the checks sync makes before it plans
// recovery. A journal that fails one stops the command with its message.
// With only, the result holds just the journals of that skill and skips
// every other record, including one it cannot read.
export function readJournals(
  root: PathValue,
  scope: SkillScope,
  options: { only?: string } = {},
): CheckedJournal[] {
  const { only } = options
  const journals: CheckedJournal[] = []

  for (const { record, kind } of transactionRecords(root)) {
    const id = basename(record, '.json')
    const own = only === undefined ? undefined : ownTransaction(record, only)

    if (only !== undefined && own === undefined) continue

    if (!transactionId.test(id))
      throw new Error(
        `Invalid skill transaction name ${portablePath(record)}. Inspect it before running Atlas.`,
      )

    const transaction = own ?? readTransaction(record)

    if ((transaction.removal === true) !== (kind === 'removal'))
      throw new Error(
        `Skill transaction ${portablePath(record)} is in the wrong folder. Inspect it before running Atlas.`,
      )

    const route = decodeRoute(root, scope, transaction.name, transaction.route)

    const { staging, backup } = transactionPaths(root, scope, route, id, kind)

    if (
      join(root.resolved, transaction.staging) !== staging ||
      join(root.resolved, transaction.backup) !== backup
    ) {
      throw new Error(
        `Unexpected paths in skill transaction ${portablePath(record)}. Inspect it before running Atlas.`,
      )
    }

    const { copied } = checkBeforeRecovery(root, scope, {
      route,
      transaction,
      staging,
    })

    journals.push({ record, kind, transaction, route, staging, backup, copied })
  }

  return journals
}

// The record when it is a readable journal of the named skill.
function ownTransaction(record: string, name: string) {
  try {
    const transaction = readTransaction(record)

    return transaction.name === name ? transaction : undefined
  } catch {
    return undefined
  }
}
