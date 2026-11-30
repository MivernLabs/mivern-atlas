import { basename, dirname, sep } from 'node:path'
import { type DiskCase, casePathKey } from '../../files/index.ts'

// The record id that a staging folder's name ends in, in lower case. Atlas
// writes record ids in lower case, and the user can rename a staging folder
// in another case. A folder that matches an unreadable record only loses
// its delete command, so matching more folders is safe.
export function recordId(folder: string): string {
  const name = basename(folder)

  return name.slice(name.lastIndexOf('.') + 1).toLowerCase()
}

// A key for each path that folds each name along it by the case rule of the
// folder that holds that name. NTFS and Linux casefold set the rule for each
// folder, so a folder's rule says nothing about the names in the folders
// below it. The key of a path starts with the key of the folder that holds
// it, so a key also tells whether one path lies inside another. A
// filesystem root such as C:\ folds by its own rule. Doctor asks for each
// folder's rule once.
export function folderCaseKey(
  pathCase: (folder: string) => DiskCase,
): (path: string) => string {
  const rules = new Map<string, DiskCase>()

  const fold = (folder: string, name: string) => {
    const rule = rules.get(folder) ?? pathCase(folder)

    rules.set(folder, rule)

    return casePathKey(rule)(name)
  }

  const key = (path: string): string => {
    const folder = dirname(path)

    if (folder === path) return fold(path, path)

    const outer = key(folder)
    const name = fold(folder, basename(path))

    return outer.endsWith(sep) ? outer + name : outer + sep + name
  }

  return key
}
