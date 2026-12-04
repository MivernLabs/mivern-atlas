import { isProgrammingError } from '../../errors/index.ts'
import {
  SkillState,
  type SkillScope,
  SkillStateError,
  skillStateLabel,
} from '../state/index.ts'
import {
  checkJournalReadAccess,
  journalAccessFailure,
} from '../transactions/index.ts'
import { scopeDirectory } from '../routes.ts'
import { personalManifest } from '../sources.ts'

// Sync reads these before it takes the write locks, in this order: the skill
// state files, the personal profile, then each journal's read access.
export function readSkillSyncState(
  root: string,
  scopeType: SkillScope,
  home?: string,
) {
  const scope = scopeDirectory(root, scopeType, home)
  const ledger = new SkillState(scope, scopeType)
  const raw = ledger.read()
  const user = scopeType === 'user'
  const manifest = user ? personalManifest(scope).manifest : undefined

  checkJournalReadAccess(scope, scopeType)

  return { scope, ledger, raw, user, manifest }
}

export type SkillStateStop =
  | { step: 'files'; file: string; error: unknown }
  | { step: 'profile'; error: unknown }
  | { step: 'journals'; file: string; error: unknown }

// Makes readSkillSyncState's steps in its order and returns the first one
// that stops sync. file is the label doctor shows, or "skills" for a state
// error that names no file.
export function skillStateStop(
  root: string,
  scopeType: SkillScope,
  home?: string,
): SkillStateStop | undefined {
  const scope = scopeDirectory(root, scopeType, home)

  try {
    new SkillState(scope, scopeType).read()
  } catch (error) {
    if (isProgrammingError(error)) throw error

    const file = error instanceof SkillStateError ? error.file : 'skills'

    return { step: 'files', file, error }
  }

  if (scopeType === 'user') {
    try {
      personalManifest(scope)
    } catch (error) {
      if (isProgrammingError(error)) throw error

      return { step: 'profile', error }
    }
  }

  const failure = journalAccessFailure(scope, scopeType)

  if (failure === undefined) return

  return {
    step: 'journals',
    file: skillStateLabel(scope, scopeType, failure.path),
    error: failure.error,
  }
}
