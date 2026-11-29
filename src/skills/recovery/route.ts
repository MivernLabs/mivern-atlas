import { join, dirname, relative, resolve, sep } from 'node:path'
import { readlinkSync } from 'node:fs'
import {
  portablePath,
  type PathValue,
  stat,
  tryPhysicalPath,
} from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { type SkillRoute, checkSkillRoute } from '../routes.ts'
import { type SkillTransaction } from '../transactions.ts'

// Checks the route of an install journal that recovery moves files through.
// A link that the user put along that route after the interruption stays at
// every rerun, so a rerun alone never helps. The message names the link that
// breaks the recorded route and the step that lets recovery run. Recovery
// never moves files through such a link.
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
    const message = brokenRouteMessage(root, journal)

    if (message === undefined) throw error

    throw new Error(message, { cause: error })
  }
}

// The message that names the link breaking the recorded route of an
// install journal, or undefined when the route holds or no link explains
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
    return brokenRouteMessage(root, journal)
  }
}

function brokenRouteMessage(
  root: PathValue,
  { route, transaction, staging }: Parameters<typeof checkRecoveryRoute>[2],
): string | undefined {
  const { requested, destination } = route
  const copy = `Skill destination "${portablePath(requested)}" of an interrupted install`

  const why =
    'Recovery moves files only through the path the install recorded, so every rerun stops here while the link stays.'

  const run = 'Then run atlas sync.'

  try {
    // The recorded destination was a physical path, so the first link along
    // it now is the change that breaks the route.
    const [moved] = links(root.resolved, destination)

    if (moved === destination)
      return `${copy} is now a link. ${why} ${replacedCopy(transaction, staging) ? 'Replace the link with the original folder.' : 'Move the link aside.'} ${run}`

    if (moved !== undefined)
      return `${copy} leads through the link ${portablePath(moved)}. ${why} Replace the link with the original folder. ${run}`

    // A link on the host's spelling of the route may be the user's own, as
    // ~/.claude/skills linked to ~/.agents/skills. It breaks the route only
    // when it no longer leads where it led when the install recorded the
    // route. The folders below the last link along the path are plain now,
    // so leading it there again restores the recorded route. The journal
    // records only the physical destination. It proves where the host skill
    // folder led, which is the destination's parent. A link above that
    // folder may have led to a folder whose own link led on, as ~/.claude
    // linked to ~/my-claude and ~/my-claude/skills linked to
    // ~/.agents/skills, so Atlas names no folder for it.
    const link = links(root.written, requested).at(-1)

    if (link === undefined) return undefined

    const target = recordedTarget(destination, relative(link, requested))

    if (target === undefined || leadsTo(link, target)) return undefined

    if (link === dirname(requested))
      return `${copy} leads through the link ${portablePath(link)}. That link no longer leads to ${portablePath(target)}. ${why} Make the link lead to ${portablePath(target)} again. ${run}`

    return `${copy} leads through the link ${portablePath(link)}. ${why} Point the link back to where it led when the install started. ${run}`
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

// Whether a link leads to folder. A link that Atlas cannot resolve, as one
// to a folder it may not search, leads to the folder its text names.
function leadsTo(link: string, folder: string): boolean {
  const physical = tryPhysicalPath(link)

  if (physical !== undefined) return physical === folder

  return resolve(dirname(link), readlinkSync(link)) === folder
}

// Each link along path below base, in order, up to the first entry that
// Atlas cannot read. A link to a file, to itself or to a folder Atlas may
// not search makes every entry below it unreadable, and that link is still
// the change that breaks the route.
function links(base: string, path: string): string[] {
  const found: string[] = []
  let current = base

  for (const part of relative(base, path).split(sep)) {
    current = join(current, part)

    try {
      if (stat(current)?.isSymbolicLink()) found.push(current)
    } catch {
      break
    }
  }

  return found
}
