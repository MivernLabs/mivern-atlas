import { join, dirname, relative, resolve, sep } from 'node:path'
import {
  portablePath,
  type PathValue,
  stat,
  physicalPath,
  tryPhysicalPath,
  isAccessDenied,
  fileIdentity,
} from '../../files/index.ts'
import { type SkillRoute, checkSkillRoute } from '../routes.ts'
import { type SkillTransaction } from '../transactions.ts'
import { unresolvedMessage } from '../path-forms.ts'
import { type CommandScope, scopedCommand } from '../command-scope.ts'
import { folderRenameSteps } from './folder-rename-steps.ts'
import { linkLead, deniedLink } from './link-target.ts'

// The failure of a journal's route check or staging path check, with the
// message that names the link breaking the recorded path. Doctor reads it to
// tell that the journal's line already reports a route that the lock also
// records.
export class BrokenRoute extends Error {}

// Checks the route of a journal that recovery moves files through: an
// install, or a removal that puts back the copy it moved into staging.
// A link that the user put along that route after the interruption stays at
// every rerun, so a rerun alone never helps. The message names the link that
// breaks the recorded route and the step that lets recovery run. Recovery
// never moves files through such a link. When Atlas names no link, a removal
// still asks for the whole path back, while an install keeps the route
// check's own error. A removal's route that Atlas cannot resolve gets the
// message sync gives for that path instead.
export function checkRecoveryRoute(
  root: PathValue,
  command: CommandScope,
  journal: {
    route: SkillRoute
    transaction: SkillTransaction
    staging: string
  },
): void {
  try {
    checkSkillRoute(root, command.scope, journal.route)
  } catch (error) {
    const message = journal.transaction.removal
      ? removalRouteMessage(root, command.flags, journal, error)
      : brokenRouteMessage(root, command.flags, journal)

    if (message === undefined) throw error

    throw new BrokenRoute(message, { cause: error })
  }
}

// The message that names the link breaking the recorded route of a
// journal, or undefined when the route holds or no link explains
// the failure.
export function brokenRoute(
  root: PathValue,
  command: CommandScope,
  journal: Parameters<typeof checkRecoveryRoute>[2],
): string | undefined {
  try {
    checkSkillRoute(root, command.scope, journal.route)

    return undefined
  } catch {
    return brokenRouteMessage(root, command.flags, journal)
  }
}

// The step that reruns sync with the scope flags of the command that stopped.
// A personal journal stays pending when sync runs for the project or for
// another home.
export function syncStep(flags: string | undefined): string {
  return `Then run ${scopedCommand('atlas sync', flags)}.`
}

// The message that names the link along the staging path of a removal
// journal that Atlas cannot read, or undefined when no link explains the
// failure. The journal recorded the staging folder's physical path, so any
// link along it now came after the removal started. A link explains the
// failure only when the walk stops right inside it because the link leads
// to a file or to itself. A link that Atlas can follow, as one to a moved
// folder that holds a file in place of a folder, explains nothing. When
// another link lies above it, as .agents linked to a folder whose skills
// entry links to a file, the journal cannot show which link changed, and
// a step on the inner link would act inside the folder that the outer link
// leads to.
//
// Moving the link aside can leave the next sync blocked, as when a host
// skill folder links to the folder the link replaced and the skill is
// still selected. The original folder restores the recorded path, so the
// message offers only that step.
export function brokenStaging(
  root: PathValue,
  flags: string | undefined,
  staging: string,
): string | undefined {
  const { found, stop } = links(root.resolved, staging)
  const link = found.at(-1)

  if (link === undefined || stop === undefined) return undefined
  if (found.length > 1 || dirname(stop.entry) !== link) return undefined
  if (stop.code !== 'ENOTDIR' && stop.code !== 'ELOOP') return undefined

  return `Skill staging folder ${portablePath(staging)} of an interrupted removal leads through the link ${portablePath(link)}. Atlas cannot follow that link. Recovery reads that folder only through the path the removal recorded, so every rerun stops here while the link stays. Replace the link with the original folder. ${syncStep(flags)}`
}

// The message for a removal that puts back its copy. A route check that
// failed on a file system error, as on a folder Atlas may not search, never
// resolved the route, which may still lead where it did. That failure keeps
// the message sync gives for the path. Only a route that resolves elsewhere
// gets a message about a changed path, and when Atlas cannot name the link
// or folder that changed, as for a host folder link replaced with a plain
// folder, it asks for the whole path back.
function removalRouteMessage(
  root: PathValue,
  flags: string | undefined,
  journal: Parameters<typeof checkRecoveryRoute>[2],
  error: unknown,
): string {
  const { route } = journal
  const code = failureCode(error)

  if (code !== undefined) return unresolvedMessage(route.requested, code)

  return (
    brokenRouteMessage(root, flags, journal) ??
    unnamedRoute(route, 'removal', flags)
  )
}

// The code of the file system error behind a failed route check, if any.
function failureCode(error: unknown): string | undefined {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    const { code } = cause as NodeJS.ErrnoException

    if (typeof code === 'string') return code
  }
}

function journalCopy(route: SkillRoute, kind: string): string {
  return `Skill destination "${portablePath(route.requested)}" of an interrupted ${kind}`
}

// The message for a route that no longer leads to the recorded folder when
// Atlas names no link or folder.
function unnamedRoute(
  route: SkillRoute,
  kind: string,
  flags: string | undefined,
): string {
  return `${journalCopy(route, kind)} no longer leads to the folder that the ${kind} recorded. ${changedAlongPath(kind, flags)}`
}

// The step for a path that changed where Atlas names no link or folder.
function changedAlongPath(kind: string, flags: string | undefined): string {
  return `A link or folder along that path changed after the ${kind} started. ${unchangedPath(kind)} Put each link and folder along that path back as it was when the ${kind} started. ${syncStep(flags)}`
}

// No link has to change when only a folder along the path changed.
function unchangedPath(kind: string): string {
  return `Recovery moves files only through the path the ${kind} recorded, so every rerun stops here until that path is back as it was.`
}

function brokenRouteMessage(
  root: PathValue,
  flags: string | undefined,
  { route, transaction, staging }: Parameters<typeof checkRecoveryRoute>[2],
): string | undefined {
  const { requested, destination } = route
  const kind = transaction.removal ? 'removal' : 'install'
  const copy = journalCopy(route, kind)

  const why = `Recovery moves files only through the path the ${kind} recorded, so every rerun stops here while the link stays.`

  const run = syncStep(flags)

  const unnamed = unnamedRoute(route, kind, flags)

  try {
    // The recorded destination was a physical path, so the first link along
    // it now is the change that breaks the route, also when Atlas cannot
    // read an entry below that link.
    const [moved] = links(root.resolved, destination).found

    if (moved === destination)
      return `${copy} is now a link. ${why} ${replacedCopy(transaction, staging) ? 'Replace the link with the original folder.' : 'Move the link aside.'} ${run}`

    if (moved !== undefined)
      return `${copy} leads through the link ${portablePath(moved)}. ${why} Replace the link with the original folder. ${run}`

    // A link on the host's spelling of the route may be the user's own, as
    // ~/.claude/skills linked to ~/.agents/skills. It breaks the route only
    // when it no longer leads where it led when the install recorded the
    // route. The folders below the last link along the path are plain now,
    // so leading it there again restores the recorded route.
    const walk = links(root.written, requested)
    const link = walk.found.at(-1)
    const folder = dirname(requested)

    // With no link along the host's spelling, the host skill folder is a
    // plain folder or missing. It led to the destination's parent when the
    // install recorded the route, so a folder at another physical path now
    // shows that the path changed. A case-insensitive disk spells one folder
    // in several ways, so the same entry at both paths proves nothing. The
    // journal records only the physical destination, so it cannot show
    // whether the host skill folder or a folder above it was the link. The
    // message names no link or folder.
    if (link === undefined) {
      const target = dirname(destination)
      const here = fileIdentity(folder)

      if (
        walk.stop !== undefined ||
        physicalPath(folder) === target ||
        (here !== undefined && here === fileIdentity(target))
      )
        return undefined

      return unnamed
    }

    if (!blamed(walk, link, folder)) return undefined

    // The journal records only the physical destination. It proves where
    // the host skill folder led, which is the destination's parent. A link
    // above that folder may have led to a folder whose own link led on, as
    // ~/.claude linked to ~/my-claude and ~/my-claude/skills linked to
    // ~/.agents/skills. The user may then have changed that link or one
    // below it, as by replacing ~/my-claude/skills with a plain folder or by
    // renaming it in case. The journal cannot tell which, so Atlas names
    // neither a link nor a folder.
    if (link !== folder) return deniedLink(link) ? undefined : unnamed

    const target = recordedTarget(destination, relative(link, requested))

    if (target === undefined) return undefined

    const lead = linkLead(link, target)

    if (lead === 'unproven') return undefined

    const respelled = respelledTarget(link, target)

    if (respelled !== undefined) {
      const steps = folderRenameSteps(respelled, target)

      return `${copy} reaches a folder whose path spelling changed. ${steps} ${run}`
    }

    // A link above the host skill folder, as ~/.claude linked to a folder
    // whose skills link leads on, or a link along that folder's link text,
    // may be the one that changed. A step on the host skill folder link
    // would then act through the changed link. When Atlas may not search
    // the folder that the link leads to, that folder may be a plain folder
    // now that was a link when the install started, as ~/current in a link
    // to ~/current that led on to ~/original. So Atlas names no link when it
    // may not search that folder.
    if (walk.found.length > 1 || lead === 'elsewhere' || walk.stop?.denied)
      return unnamed

    return `${copy} leads through the link ${portablePath(link)}. That link no longer leads to ${portablePath(target)}. ${why} Make the link lead to ${portablePath(target)} again. ${run}`
  } catch {
    return undefined
  }
}

// Whether recovery needs the folder that stood at the copy's path. An
// adoption and an in-place update keep that folder. Otherwise recovery needs
// it once the install published its staged copy there, and while an update
// that recorded the old copy has not moved it into staging yet. Before the
// install publishes, or while the old copy waits in staging, recovery
// discards the staged files or puts the old copy back at an empty path.
function replacedCopy(transaction: SkillTransaction, staging: string) {
  if (transaction.adoption !== undefined || transaction.inPlace) return true
  if (transaction.publication === undefined) return false

  const staged = stat(join(staging, 'staged')) !== undefined
  const backup = stat(join(staging, 'previous')) !== undefined

  return !staged || (transaction.previous !== undefined && !backup)
}

// The folder that a link led to when the path below it, followed from that
// folder, reached the recorded destination, or undefined when the
// destination does not end with that path, as on a disk that spells a
// folder its own way.
function recordedTarget(destination: string, below: string) {
  const target = resolve(destination, ...below.split(sep).map(() => '..'))

  return join(target, below) === destination ? target : undefined
}

// The folder that the link reaches when it is the recorded folder under a
// spelling the disk resolves differently, as after a rename in case on a
// disk that folds case. Renaming each folder back restores the route. The
// write check still requires the exact recorded path. A link that does not
// resolve leaves linkLead's answer in place.
function respelledTarget(link: string, recorded: string): string | undefined {
  let current: string

  try {
    current = physicalPath(link)
  } catch {
    return undefined
  }

  if (current === recorded) return undefined

  return tryPhysicalPath(recorded) === current && stat(current)?.isDirectory()
    ? current
    : undefined
}

// Whether a walk along the host's spelling may name its last link. When the
// walk stopped at an entry that Atlas may not read, that entry may be the
// cause, and the link may be unchanged. An entry that Atlas cannot read for
// another reason, right inside the link, comes from a link to a file or to
// itself. Below a plain folder under the link it comes from that folder. A
// host skill folder link to a folder that Atlas may not search stops the
// walk at the copy's path, the last entry. linkLead then shows whether that
// link leads elsewhere, and the message names no link.
function blamed(walk: Walk, link: string, folder: string): boolean {
  const { stop } = walk

  if (stop === undefined) return true
  if (dirname(stop.entry) !== link) return false

  return !stop.denied || link === folder
}

// The links along a path below base, in order, up to the first entry that
// Atlas cannot read, and that entry with its error code. A link to a file,
// to itself or to a folder Atlas may not search makes every entry below it
// unreadable.
type Walk = {
  found: string[]
  stop?: { entry: string; denied: boolean; code: string | undefined }
}

function links(base: string, path: string): Walk {
  const found: string[] = []
  let current = base

  for (const part of relative(base, path).split(sep)) {
    current = join(current, part)

    try {
      if (stat(current)?.isSymbolicLink()) found.push(current)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      const denied = isAccessDenied(error)

      return { found, stop: { entry: current, denied, code } }
    }
  }

  return { found }
}
