import { basename, dirname } from 'node:path'
import { type DiskCase, casePathKey } from '../../files/index.ts'

// The record id that a staging folder's name ends in, in lower case. Atlas
// writes record ids in lower case, and the user can rename a staging folder
// in another case. A folder that matches an unreadable record only loses
// its delete command, so matching more folders is safe.
export function recordId(folder: string): string {
  const name = basename(folder)

  return name.slice(name.lastIndexOf('.') + 1).toLowerCase()
}

// A key for each path by the case rule of the folder that holds it. Two
// paths that name one folder share that parent folder on the disk, so the
// same rule applies to both. Doctor reads each folder's rule once.
export function folderCaseKey(
  pathCase: (folder: string) => DiskCase,
): (path: string) => string {
  const rules = new Map<string, DiskCase>()

  return (path) => {
    const folder = dirname(path)
    const rule = rules.get(folder) ?? pathCase(folder)

    rules.set(folder, rule)

    return casePathKey(rule)(path)
  }
}
