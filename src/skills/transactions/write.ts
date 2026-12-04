import { replaceFile } from '../../files/index.ts'
import { type SkillTransaction } from './record.ts'
import { type Journal } from './transactions.ts'

export function writeJournal(journal: Journal, next: SkillTransaction): void {
  replaceFile(journal.record, JSON.stringify(next) + '\n', undefined, {
    // Keep the shared record current even when a directory flush or staged
    // folder cleanup fails after rename.
    afterRename() {
      Object.assign(journal.transaction, next)
    },
  })
}
