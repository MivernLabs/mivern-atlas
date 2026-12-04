import { type Diagnostic, diagnostic, mark } from '../../output/index.ts'
import { type ProjectContext, label, scopedStep } from '../context.ts'
import { readLock } from '../lockfile.ts'
import { isProgrammingError } from '../../errors/index.ts'
import { checkStateReadAccess } from '../../files/index.ts'
import { type Lockfile, serializeLockfile } from '../../lock/index.ts'
import { type PackGroups, type Selection } from '../../manifest/index.ts'
import { lockSelections } from '../write-plan.ts'
import { doctorMessage } from './sync-gate.ts'
import { type SyncStops } from './sync-stops.ts'

type DoctorLock = {
  value: Lockfile | undefined
  invalid: boolean
  diagnostics: Diagnostic[]
}

// Project sync stops on an unreadable atlas.lock.json before it reads the
// rules or the skill state.
export function checkLockAccess(
  context: ProjectContext,
  stops: SyncStops,
): Diagnostic[] {
  try {
    checkStateReadAccess(context.lockfile)

    return []
  } catch (error) {
    if (isProgrammingError(error)) throw error

    const file = label(context, context.lockfile)
    const message = doctorMessage(error)
    stops.stop('access', file, message)

    return [diagnostic('fail', file, message)]
  }
}

// Sync reads atlas.lock.json after it takes the write locks. An unreadable
// project lock already has its line from checkLockAccess.
export function readDoctorLock(
  context: ProjectContext,
  readable: boolean,
  stops: SyncStops,
): DoctorLock {
  if (!readable) return { value: undefined, invalid: true, diagnostics: [] }

  try {
    return { value: readLock(context), invalid: false, diagnostics: [] }
  } catch (error) {
    if (isProgrammingError(error)) throw error

    const file = label(context, context.lockfile)
    const message = doctorMessage(error)
    stops.stop('guidance-inputs', file, message)

    return {
      value: undefined,
      invalid: true,
      diagnostics: [diagnostic('fail', file, message)],
    }
  }
}

// Sync rewrites a missing or stale lock, so this line keeps its repair advice.
export function checkPins(
  context: ProjectContext,
  manifestLabel: string,
  lock: DoctorLock,
  resolved: PackGroups<Selection>,
): Diagnostic[] {
  const available = 'All pinned packs are available.'

  const diagnostics = [
    diagnostic(
      'ok',
      manifestLabel,
      manifestLabel === '.atlas/atlas.json'
        ? [
            available,
            ' To migrate, move this file to root ',
            mark('path', 'atlas.json'),
            ' and run ',
            mark('command', 'atlas sync'),
            '.',
          ]
        : available,
    ),
  ]

  if (lock.invalid) return diagnostics

  const lockFile = label(context, context.lockfile)

  const matches =
    lock.value !== undefined &&
    serializeLockfile(lock.value) ===
      serializeLockfile(lockSelections(resolved))

  diagnostics.push(
    matches
      ? diagnostic('ok', lockFile, 'Lock matches the selected packs.')
      : diagnostic('fail', lockFile, 'Lock is missing or stale.', [
          'Run ',
          ...scopedStep(context, 'atlas sync'),
          '.',
        ]),
  )

  return diagnostics
}
