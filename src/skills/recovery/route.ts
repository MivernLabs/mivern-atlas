import { join, dirname, relative, resolve, sep } from 'node:path'
import {
  portablePath,
  type PathValue,
  stat,
  physicalPath,
  tryPhysicalPath,
  isAccessDenied,
} from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { type SkillRoute, checkSkillRoute } from '../routes.ts'
import { type SkillTransaction } from '../transactions.ts'
import { unresolvedMessage } from '../path-forms.ts'
import { folderRenameSteps } from './folder-rename-steps.ts'

// The failure of a journal's route check, with the message that names the
// link breaking the recorded route. Doctor reads it to tell that
// the journal's line already reports a route that the lock also records.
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
  scope: SkillScope,
  journal: {
    route: SkillRoute
    transaction: SkillTransaction
    staging: string
  },
): void {
  try {
    checkSkillRoute(root, scope, journal.route)
  } catch (error) {
    const message = journal.transaction.removal
      ? removalRouteMessage(root, scope, journal, error)
      : brokenRouteMessage(root, scope, journal)

    if (message === undefined) throw error

    throw new BrokenRoute(message, { cause: error })
  }
}

// The message that names the link breaking the recorded route of a
// journal, or undefined when the route holds or no link explains
// the failure.
export function brokenRoute(
  root: PathValue,
  scope: SkillScope,
  journal: Parameters<typeof checkRecoveryRoute>[2],
): string | undefined {
  try {
    checkSkillRoute(root, scope, journal.route)

    return undefined
  } catch {
    return brokenRouteMessage(root, scope, journal)
  }
}

// The step that reruns sync in the scope of the journal. A personal journal
// stays pending when sync runs for the project.
export function syncStep(scope: SkillScope): string {
  return `Then run atlas sync${scope === 'user' ? ' --scope user' : ''}.`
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
  scope: SkillScope,
  journal: Parameters<typeof checkRecoveryRoute>[2],
  error: unknown,
): string {
  const { route } = journal
  const code = failureCode(error)

  if (code !== undefined) return unresolvedMessage(route.requested, code)

  return (
    brokenRouteMessage(root, scope, journal) ??
    `${journalCopy(route, 'removal')} no longer leads to the folder the removal recorded. ${changedAlongPath('removal', scope)}`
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

// The step for a path that changed where Atlas names no link or folder. No
// link has to change when only a folder along the path changed.
function changedAlongPath(kind: string, scope: SkillScope): string {
  return `A link or folder along that path changed after the ${kind} started. Recovery moves files only through the path the ${kind} recorded, so every rerun stops here until that path is back as it was. Put each link and folder along that path back as it was when the ${kind} started. ${syncStep(scope)}`
}

function brokenRouteMessage(
  root: PathValue,
  scope: SkillScope,
  { route, transaction, staging }: Parameters<typeof checkRecoveryRoute>[2],
): string | undefined {
  const { requested, destination } = route
  const kind = transaction.removal ? 'removal' : 'install'
  const copy = journalCopy(route, kind)

  const why = `Recovery moves files only through the path the ${kind} recorded, so every rerun stops here while the link stays.`

  const run = syncStep(scope)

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

    if (link === undefined || !blamed(walk, link)) return undefined

    // The journal records only the physical destination. It proves where
    // the host skill folder led, which is the destination's parent. A link
    // above that folder may have led to a folder whose own link led on, as
    // ~/.claude linked to ~/my-claude and ~/my-claude/skills linked to
    // ~/.agents/skills. The user may then have changed that link or one
    // below it, as by replacing ~/my-claude/skills with a plain folder or by
    // renaming it in case. The journal cannot tell which, so Atlas names
    // neither a link nor a folder.
    if (link !== dirname(requested)) {
      if (deniedLink(link)) return undefined

      return `${copy} goes through a link. ${changedAlongPath(kind, scope)}`
    }

    const target = recordedTarget(destination, relative(link, requested))

    if (target === undefined) return undefined

    const change = hostLinkChange(link, target)

    if (change === undefined) return undefined

    if (change.kind === 'spelling') {
      const steps = folderRenameSteps(change.current, target)

      return `${copy} reaches a folder whose path spelling changed. ${steps} ${run}`
    }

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

// The link can still reach the recorded folder under a spelling the disk
// resolves differently. Resolve both spellings for the advice. The write
// check still requires the exact recorded path.
function hostLinkChange(
  link: string,
  recorded: string,
): { kind: 'spelling'; current: string } | { kind: 'elsewhere' } | undefined {
  let current: string

  try {
    current = physicalPath(link)
  } catch (error) {
    // A permission failure leaves the target unknown. A broken link leads
    // nowhere.
    return isAccessDenied(error) ? undefined : { kind: 'elsewhere' }
  }

  if (current === recorded) return undefined

  return tryPhysicalPath(recorded) === current && stat(current)?.isDirectory()
    ? { kind: 'spelling', current }
    : { kind: 'elsewhere' }
}

// Whether Atlas may not search a folder along the link, so it cannot show
// where the link leads.
function deniedLink(link: string): boolean {
  try {
    physicalPath(link)

    return false
  } catch (error) {
    return isAccessDenied(error)
  }
}

// Whether a walk along the host's spelling may name its last link. When the
// walk stopped at an entry that Atlas may not read, that entry may be the
// cause, and the link may be unchanged. An entry that Atlas cannot read for
// another reason, right inside the link, comes from a link to a file or to
// itself. Below a plain folder under the link it comes from that folder.
function blamed(walk: Walk, link: string): boolean {
  const { stop } = walk

  if (stop === undefined) return true

  return !stop.denied && dirname(stop.entry) === link
}

// The links along a path below base, in order, up to the first entry that
// Atlas cannot read, and that entry. A link to a file, to itself or to a
// folder Atlas may not search makes every entry below it unreadable.
type Walk = {
  found: string[]
  stop?: { entry: string; denied: boolean }
}

function links(base: string, path: string): Walk {
  const found: string[] = []
  let current = base

  for (const part of relative(base, path).split(sep)) {
    current = join(current, part)

    try {
      if (stat(current)?.isSymbolicLink()) found.push(current)
    } catch (error) {
      return { found, stop: { entry: current, denied: isAccessDenied(error) } }
    }
  }

  return { found }
}
