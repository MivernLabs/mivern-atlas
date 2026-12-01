import { basename, dirname, sep } from 'node:path'
import { type DiskCase, casePathKey } from '../../files/index.ts'
import { transactionId } from '../transactions.ts'
import { type JournalStaging, decidingJournal } from '../journal-diagnostics.ts'

// The record id that a staging folder's name ends in, in lower case. Atlas
// writes record ids in lower case, and the user can rename a staging folder
// in another case. A folder that matches a record by id only loses its
// delete command, so matching more folders is safe.
export function recordId(folder: string): string {
  const name = basename(folder)

  return name.slice(name.lastIndexOf('.') + 1).toLowerCase()
}

// Readable journal records by the id in their file name or recorded staging
// path. When two records share an id, the one that stops sync decides, then
// one that sync recovers, then one that sync drops.
export function readableRecordsById(
  journals: ReadonlyMap<string, JournalStaging>,
  records?: ReadonlyMap<string, JournalStaging>,
): Map<string, JournalStaging> {
  const byId = new Map<string, JournalStaging>()

  const add = (id: string, journal: JournalStaging) => {
    if (!transactionId.test(id)) return

    const known = byId.get(id)

    byId.set(id, known ? decidingJournal(known, journal) : journal)
  }

  for (const [id, journal] of records ?? []) add(id, journal)

  for (const [recorded, journal] of journals) {
    add(basename(journal.record, '.json').toLowerCase(), journal)
    add(recordId(recorded), journal)
  }

  return byId
}

// A key for each path that folds each name below the scope folder by the
// case rule of the folder that holds that name. NTFS and Linux casefold set
// the rule for each folder, so a folder's rule says nothing about the names
// in the folders below it. The key of a path starts with the key of the
// folder that holds it, so a key also tells whether one path lies inside
// another. The scope folder and the folders above it stay exact, and so
// does a path outside the scope folder. Reading the rule of such a folder
// lists it and looks up a name in it, which on Linux can mount another
// user's autofs home or hang on an unresponsive network mount. Doctor asks
// for each folder's rule once.
export function folderCaseKey(
  scope: string,
  pathCase: (folder: string) => DiskCase,
): (path: string) => string {
  const rules = new Map<string, DiskCase>()
  const inner = scope.endsWith(sep) ? scope : scope + sep

  const fold = (folder: string, name: string) => {
    const rule = rules.get(folder) ?? pathCase(folder)

    rules.set(folder, rule)

    return casePathKey(rule)(name)
  }

  const key = (path: string): string => {
    if (!path.startsWith(inner)) return path

    const folder = dirname(path)
    const outer = key(folder)
    const name = fold(folder, basename(path))

    return outer.endsWith(sep) ? outer + name : outer + sep + name
  }

  return key
}
