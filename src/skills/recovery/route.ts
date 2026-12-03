import { join, dirname } from 'node:path'
import { type CommandScope, scopedCommand } from '../../output/index.ts'
import {
  portablePath,
  type PathValue,
  stat,
  physicalPath,
  fileIdentity,
} from '../../files/index.ts'
import { type SkillRoute, checkSkillRoute } from '../routes.ts'
import { installRecords, type State } from '../state/index.ts'
import { type SkillTransaction } from '../transactions/index.ts'
import { unresolvedMessage } from '../path-forms.ts'
import { isBrokenPathCode } from '../link-walk.ts'
import {
  hostTargetAdvice,
  linkedFileBlock,
  plainFileBlock,
  requestedParentFileStep,
} from './host-target-advice.ts'
import { deniedLink } from './link-target.ts'
import { blamed, links } from './route-walk.ts'

// The failure of a journal's route check or staging path check, with the
// message that names the link breaking the recorded path. Doctor reads it to
// tell that the journal's line already reports a route that the lock also
// records.
export class BrokenRoute extends Error {}

// Recovery checks the recorded route before moving files for an install or
// restoring a copy an interrupted removal put into staging.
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

// A file can hide a staging folder even when the system reports the path
// below it as missing. Identify that obstruction before planning recovery.
export function recoveryFileBlock(
  root: PathValue,
  command: CommandScope,
  { route, transaction }: Parameters<typeof checkRecoveryRoute>[2],
  state: Pick<State, 'installs' | 'pins'>,
): string | undefined {
  if (transaction.identity === undefined && !transaction.adoption)
    return undefined

  const { requested, destination } = route
  const { file, found } = links(root.resolved, destination)

  if (found.length > 0) return undefined

  const walk = links(root.written, requested)
  const link = walk.found.at(-1)
  const folder = dirname(requested)
  const copy = journalCopy(route, transaction.removal ? 'removal' : 'install')
  const run = syncStep(command.flags)

  try {
    if (!transaction.removal && file === destination && stat(file)?.isFile()) {
      // Every journal holds a backup path, even a fresh install's. Older
      // journals need a pin and an install record for the same route.
      const updating =
        transaction.updating ??
        (Object.hasOwn(state.pins, transaction.name) &&
          installRecords(state, transaction.name)?.some(
            (copy) =>
              copy.identity !== undefined &&
              copy.requested === transaction.route.requested &&
              copy.destination === transaction.route.destination,
          ))

      if (
        updating ||
        transaction.adoption !== undefined ||
        transaction.inPlace === true ||
        transaction.publication !== undefined ||
        transaction.previous !== undefined
      )
        return `A file occupies the recorded skill copy path ${portablePath(file)} of an interrupted install. Move the file aside and put the original skill folder back if you moved it. ${run}`
    }

    if (transaction.identity === undefined) return undefined

    if (link === undefined) {
      const blocked = plainFileBlock({
        destination,
        file,
        writtenFile: walk.file,
        copy,
        run,
      })

      if (blocked !== undefined || transaction.removal) return blocked

      const step = requestedParentFileStep(walk, folder)

      return step === undefined
        ? undefined
        : `${copy} is blocked. ${step} ${run}`
    }

    if (
      file === undefined ||
      file === destination ||
      walk.found.length > 1 ||
      link !== folder ||
      !blamed(walk, link, folder)
    )
      return undefined

    return linkedFileBlock({
      link,
      recorded: dirname(destination),
      file,
      copy,
      run,
    })
  } catch {
    return undefined
  }
}

// The step that reruns sync with the scope flags of the command that stopped.
// A personal journal stays pending when sync runs for the project or for
// another home.
export function syncStep(flags: string | undefined): string {
  return `Then run ${scopedCommand('atlas sync', flags)}.`
}

// A single new link can explain why a removal's recorded staging path
// fails immediately below it. Restoring the folder also restores host
// paths that previously led to it.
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

// Guidance checks accept broken paths such as dangling links. Recovery can
// name those links, while other filesystem errors keep guidance's message.
function removalRouteMessage(
  root: PathValue,
  flags: string | undefined,
  journal: Parameters<typeof checkRecoveryRoute>[2],
  error: unknown,
): string {
  const { route } = journal
  const code = failureCode(error)

  if (code !== undefined && !isBrokenPathCode(code))
    return unresolvedMessage(route.requested, code)

  const advice = brokenRouteMessage(root, flags, journal)

  if (advice !== undefined) return advice
  if (code !== undefined) return unresolvedMessage(route.requested, code)

  return unnamedRoute(route, 'removal', flags)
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
    const recordedWalk = links(root.resolved, destination)
    const [moved] = recordedWalk.found

    if (moved === destination)
      return `${copy} is now a link. ${why} ${replacedCopy(transaction, staging) ? 'Replace the link with the original folder.' : 'Move the link aside.'} ${run}`

    if (moved !== undefined)
      return `${copy} leads through the link ${portablePath(moved)}. ${why} Replace the link with the original folder. ${run}`

    const walk = links(root.written, requested)
    const link = walk.found.at(-1)
    const folder = dirname(requested)

    // Same-identity spellings do not prove that a plain folder moved.
    if (link === undefined) {
      if (transaction.removal) {
        const step = requestedParentFileStep(walk, folder)

        if (step !== undefined) return `${copy} is blocked. ${step} ${run}`
      }

      const advice = hostTargetAdvice({ route, copy, run, why, unnamed })

      if (advice !== undefined) return advice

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

    // The journal cannot attribute a changed route to a link above the host folder.
    if (link !== folder) return deniedLink(link) ? undefined : unnamed

    return hostTargetAdvice({
      route,
      copy,
      run,
      why,
      link,
      unnamed,
      file: recordedWalk.file,
      ambiguous: walk.found.length > 1 || walk.stop?.denied === true,
    })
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
