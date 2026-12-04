import { replaceFile } from '../../files/index.ts'
import { type Journal, type SkillTransaction } from '../transactions/index.ts'

export function writeInstallJournal(
  journal: Journal,
  next: SkillTransaction,
): void {
  replaceFile(journal.record, JSON.stringify(next) + '\n', undefined, {
    // Cleanup checks this record against disk. Keep its shared object current
    // even when the directory flush or staged folder cleanup fails after rename.
    afterRename() {
      Object.assign(journal.transaction, next)
    },
  })
}
