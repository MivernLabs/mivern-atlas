import { errorMessage } from '../../errors/index.ts'

export type SkillFailure = { readonly name: string; readonly error: unknown }

// A skill that sync could not load or plan. Sync then changes no skill,
// because recovery and retirement keep the copies that hold a source of any
// skill sync loads, and a failed skill leaves that set incomplete. The
// message stays the first failure's, as when sync stopped on it.
export class SkillSyncFailure extends Error {
  constructor(readonly failures: readonly SkillFailure[]) {
    super(errorMessage(failures[0]?.error))
    this.name = 'SkillSyncFailure'
  }
}
