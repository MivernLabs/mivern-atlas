import { dirname, join, sep } from 'node:path'
import { type OutputPart } from '../../output/index.ts'
import { stat, tryPhysicalPath } from '../../files/index.ts'

// The folders that journals' staging paths lead to through a link, at the
// staging path or in a folder above it below the scope folder. Sync stops on
// such a link or deletes only a link at the staging path, and leaves the
// folder it leads to, which may be the staging folder that the journal
// needs. So that folder, and a staging folder that holds it, get no delete
// command. Doctor resolves these paths only to find that folder, never to
// give advice for it as the journal's staging folder. A path without a link
// along it names no such folder, even when its physical path differs in
// letter case, as on a case-insensitive disk.
export function linkTargets(
  scope: string,
  stagings: Iterable<string>,
): Set<string> {
  const targets = new Set<string>()

  for (const staging of stagings) {
    try {
      // A link above a missing staging entry resolves to a path that holds
      // nothing, so it names no folder.
      if (stat(staging) === undefined) continue
      if (!linkAlong(scope, staging)) continue

      const target = tryPhysicalPath(staging)

      // A staging path that leads to a file names no staging folder that a
      // record could need, so it withholds no command.
      if (target === undefined) continue
      if (!stat(target)?.isDirectory()) continue

      targets.add(target)
    } catch {
      // A path that Atlas cannot resolve names no folder.
    }
  }

  return targets
}

// Whether an entry at path, or a folder above it below scope, is a link,
// read without following a link. Journals record physical paths, so a link
// there came later. The disk looks each entry up by its own case rule, so a
// folder spelled in another case than the disk counts as no link.
export function linkAlong(scope: string, path: string): boolean {
  for (let entry = path; entry !== scope; entry = dirname(entry)) {
    if (stat(entry)?.isSymbolicLink()) return true
    if (dirname(entry) === entry) return false
  }

  return false
}

// How folder relates to the folders that journals' staging paths lead to.
// It is one of them, holds one inside its previous folder or is that
// previous folder, or holds one elsewhere. Deleting the folder deletes the
// one it holds, and moving its previous folder moves one held there.
export type LinkTarget = 'target' | 'previous' | 'holding'

// key compares paths by the disk's case rule. A folder matches when its path
// matches a target's exactly or by key, so the key only adds matches, and a
// match only withholds a command.
export function linkTarget(
  targets: ReadonlySet<string>,
  folder: string,
  key: (path: string) => string,
): LinkTarget | undefined {
  const same = (path: string, other: string) =>
    path === other || key(path) === key(other)

  const inside = (path: string, outer: string) =>
    path.startsWith(outer + sep) || key(path).startsWith(key(outer) + sep)

  const found = [...targets]

  if (found.some((target) => same(target, folder))) return 'target'

  const previous = join(folder, 'previous')
  const held = found.filter((target) => inside(target, folder))

  const inPrevious = held.some(
    (target) => same(target, previous) || inside(target, previous),
  )

  if (inPrevious) return 'previous'
  if (held.length > 0) return 'holding'

  return undefined
}

// The advice in place of all other advice for a folder that a journal's
// staging path leads to, or that holds such a folder in its previous
// folder, so that neither the delete command nor the command that moves
// previous back leaves that folder in place.
export function targetAdvice(
  target: LinkTarget | undefined,
): OutputPart[] | undefined {
  if (target === 'target') return linkedTargetAdvice
  if (target === 'previous') return holdingTargetAdvice

  return undefined
}

// The advice in place of the delete command alone for a folder that holds
// such a folder outside its previous folder. Moving previous back leaves the
// held folder in place, so the command that does it stays.
export function targetDeletion(
  target: LinkTarget | undefined,
): OutputPart[] | undefined {
  return target === 'holding' ? holdingTargetAdvice : undefined
}

const linkedTargetAdvice: OutputPart[] = [
  "\nA record's staging path links to this folder. The record may need it as its staging folder. Atlas prints no command to delete this folder.",
]

const holdingTargetAdvice: OutputPart[] = [
  "\nA record's staging path links to a folder inside this folder. The record may need that folder as its staging folder. Atlas prints no command to delete this folder.",
]
