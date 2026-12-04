import { basename } from 'node:path'
import { checkStateReadAccess } from '../files/index.ts'
import { isProgrammingError } from '../errors/index.ts'
import { type JournalKind, transactionId } from './transactions/index.ts'
import { type JournalStop } from './journal-records.ts'

// A journal line that stops sync. kind orders it: a record sync cannot read,
// which sync checks before it takes the locks, then a record whose own checks
// fail, then a record whose recovery planning fails. message is the line's
// message, and cause is the stop alone.
export type JournalStopLine = {
  kind: 'access' | 'record' | 'recovery'
  file: string
  message: string
  cause: string
}

// The stopping journals, in the order sync reaches them. records comes in
// sync's listing order, and recovery marks a stop from recovery planning.
export function journalStopLines(
  records: readonly {
    record: string
    kind: JournalKind
    stopped: JournalStop
    recovery: boolean
  }[],
  label: (file: string) => string,
): JournalStopLine[] {
  const lines = records.map(({ record, kind, stopped, recovery }) => ({
    kind: recovery
      ? ('recovery' as const)
      : deniedRecord(record)
        ? ('access' as const)
        : ('record' as const),
    file: label(record),
    message: `Recorded skill ${kind} stops atlas sync. ${stopped.message}`,
    cause: stopped.message,
  }))

  const order = ['access', 'record', 'recovery'] as const

  return order.flatMap((kind) => lines.filter((line) => line.kind === kind))
}

// Sync checks read access before it takes the locks, and only for a record
// named by a transaction id.
function deniedRecord(record: string): boolean {
  if (!transactionId.test(basename(record, '.json'))) return false

  try {
    checkStateReadAccess(record)

    return false
  } catch (error) {
    if (isProgrammingError(error)) throw error

    return true
  }
}
