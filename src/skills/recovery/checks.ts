import { accessSync, constants, statSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { type CommandScope } from '../../output/index.ts'
import {
  portablePath,
  type PathValue,
  isAccessDenied,
  stat,
} from '../../files/index.ts'
import { type SkillRoute, skillDestination } from '../routes.ts'
import { type State } from '../state/index.ts'
import { isBrokenPathCode } from '../path-forms.ts'
import {
  type Journal,
  unexpectedTransactionContent,
} from '../transactions/index.ts'
import { copiedStaging } from '../removal/index.ts'
import { onlyDropped } from './recovery.ts'
import { links } from './route-walk.ts'
import {
  BrokenRoute,
  checkRecoveryRoute,
  brokenRoute,
  brokenStaging,
  recoveryFileBlock,
  syncStep,
} from './route.ts'

type RecoveryJournal = Journal & {
  route: SkillRoute
  staging: string
}

export function stageRoute(route: SkillRoute, stage: string): SkillRoute {
  return {
    requested: join(dirname(route.requested), basename(stage)),
    destination: stage,
  }
}

// The checks sync makes on a journal before it plans recovery. Doctor makes
// the same checks, so both stop on the same message. Returns whether the
// journal's staging folder came with a copy of the project or profile.
export function checkBeforeRecovery(
  root: PathValue,
  command: CommandScope,
  journal: RecoveryJournal,
  state: Pick<State, 'installs' | 'pins'>,
): { copied: boolean } {
  const { route, transaction, staging } = journal
  const copied = readStaging(root, command, journal, state)

  const blocked = copied
    ? undefined
    : recoveryFileBlock(root, command, journal, state)

  if (blocked !== undefined) throw new BrokenRoute(blocked)

  if (transaction.removal && transaction.identity !== undefined) {
    checkRemovalHost(root, command, journal)
  }

  // A removal deletes only entries whose identity it recorded, and it
  // moves a copy only after it checks the copy's path again. The user can
  // link the copy's path or its host folder between commands, so recovery
  // does not stop on such a link before it decides what to do. An install
  // journal without a staging identity and no adoption, or one whose
  // staging folder came with a copy, is only dropped and touches nothing
  // through its route, so the route checks do not stop it either.
  if (transaction.removal || onlyDropped(transaction, copied)) return { copied }

  checkRecoveryRoute(root, command, journal)

  checkInstallStaging(command, journal)

  skillDestination(root, command.scope, stageRoute(route, staging), [
    'staged/SKILL.md',
    'previous/SKILL.md',
  ])

  return { copied }
}

// A missing entry can be left by cleanup. An existing entry must lead to a
// readable, searchable folder. A link to such a folder still goes through
// the staging resource checks for link advice.
function checkInstallStaging(
  command: CommandScope,
  journal: RecoveryJournal,
): void {
  const { staging } = journal

  try {
    const entry = stat(staging)

    if (entry === undefined) return

    const target = entry.isSymbolicLink() ? statSync(staging) : entry

    if (target.isDirectory()) {
      accessSync(staging, constants.R_OK | constants.X_OK)

      return
    }
  } catch (error) {
    if (isAccessDenied(error)) {
      throw unreadableStagingError(command, journal, error)
    }

    if (!isBrokenPathCode((error as NodeJS.ErrnoException).code)) throw error
  }

  throw unexpectedTransactionContent(journal)
}

// A missing host folder, dangling link or file can hide a staged copy.
function checkRemovalHost(
  root: PathValue,
  command: CommandScope,
  journal: RecoveryJournal,
): void {
  const host = dirname(journal.staging)
  const entry = removalHostEntry(host)

  if (entry?.isDirectory()) return

  // Clear a file above the recorded host before a host link can lead back there.
  const walk = entry === undefined ? links(root.resolved, host) : undefined
  const blocked = walk?.file !== undefined && walk.found.length === 0

  const message =
    entry === undefined && !blocked
      ? brokenRoute(root, command, journal)
      : undefined

  const problem = entry === undefined ? 'is missing' : 'is not a directory'

  throw new BrokenRoute(
    message ??
      `The recorded host folder ${portablePath(host)} of an interrupted removal ${problem}. It may hold the staged skill copy. Put the folder back. ${syncStep(command.flags)}`,
  )
}

function removalHostEntry(host: string): ReturnType<typeof statSync> {
  try {
    return statSync(host, { throwIfNoEntry: false })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOTDIR') throw error

    return undefined
  }
}

// Whether the staging folder came with a copy. Recovery decides that from
// the staging path, which a link that breaks an install's route can make
// unreadable, as a link to a folder Atlas may not search, to a file or to
// itself. The route's message then names that link. A removal records no
// route that Atlas checks before it moves a copy, so a link along its
// staging path that Atlas cannot follow, as one to a file or to itself, gets
// a message that names it. Otherwise a folder that Atlas may not search
// keeps the folder at the staging path from Atlas, and that folder may hold
// the copy from before the interrupted command, so sync stops until Atlas
// can read it. Any other failure, as a file in place of a folder or a
// Windows file ID that Atlas cannot read, keeps its own message and step.
function readStaging(
  root: PathValue,
  command: CommandScope,
  journal: RecoveryJournal,
  state: Pick<State, 'installs' | 'pins'>,
): boolean {
  try {
    return copiedStaging(journal)
  } catch (error) {
    const { transaction, staging } = journal
    const denied = isAccessDenied(error)
    const code = (error as NodeJS.ErrnoException).code

    const blocked =
      code === 'ENOTDIR' || code === 'ENOENT'
        ? recoveryFileBlock(root, command, journal, state)
        : undefined

    if (blocked !== undefined) throw new BrokenRoute(blocked, { cause: error })

    // On POSIX, a file at or above the recorded host blocks lstat of staging.
    // Keep the existing advice when a link lies along the staging path.
    if (
      code === 'ENOTDIR' &&
      transaction.removal &&
      transaction.identity !== undefined &&
      links(root.resolved, dirname(staging)).found.length === 0
    ) {
      checkRemovalHost(root, command, journal)
    }

    const broken = transaction.removal
      ? undefined
      : brokenRoute(root, command, journal)

    if (broken !== undefined) throw new BrokenRoute(broken, { cause: error })

    const linked =
      transaction.removal && !denied
        ? brokenStaging(root, command.flags, staging)
        : undefined

    if (linked !== undefined) throw new BrokenRoute(linked, { cause: error })
    if (!denied) throw error

    throw unreadableStagingError(command, journal, error)
  }
}

function unreadableStagingError(
  command: CommandScope,
  { staging, transaction }: RecoveryJournal,
  cause: unknown,
): Error {
  const kind = transaction.removal ? 'removal' : 'install'

  return new Error(
    `Atlas cannot read the staging folder ${portablePath(staging)} from an interrupted ${kind}. That folder may hold the skill copy from before the ${kind}. Atlas keeps the record and stops on every rerun. Give Atlas access to every folder along that path. ${syncStep(command.flags)}`,
    { cause },
  )
}
