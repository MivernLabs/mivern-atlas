import { join, dirname, basename } from 'node:path'
import {
  portablePath,
  type PathValue,
  isAccessDenied,
} from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { type SkillRoute, skillDestination } from '../routes.ts'
import { type SkillTransaction } from '../transactions.ts'
import { copiedStaging } from '../removal/index.ts'
import { onlyDropped } from './recovery.ts'
import {
  BrokenRoute,
  checkRecoveryRoute,
  brokenRoute,
  syncStep,
} from './route.ts'

type Journal = {
  route: SkillRoute
  transaction: SkillTransaction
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
  scope: SkillScope,
  journal: Journal,
): { copied: boolean } {
  const { route, transaction, staging } = journal
  const copied = readStaging(root, scope, journal)

  // A removal deletes only entries whose identity it recorded, and it
  // moves a copy only after it checks the copy's path again. The user can
  // link the copy's path or its host folder between commands, so recovery
  // does not stop on such a link before it decides what to do. An install
  // journal without a staging identity and no adoption, or one whose
  // staging folder came with a copy, is only dropped and touches nothing
  // through its route, so the route checks do not stop it either.
  if (transaction.removal || onlyDropped(transaction, copied)) return { copied }

  checkRecoveryRoute(root, scope, journal)

  skillDestination(root, scope, stageRoute(route, staging), [
    'staged/SKILL.md',
    'previous/SKILL.md',
  ])

  return { copied }
}

// Whether the staging folder came with a copy. Recovery decides that from
// the staging path, which a link that breaks an install's route can make
// unreadable, as a link to a folder Atlas may not search, to a file or to
// itself. The route's message then names that link. Otherwise a folder that
// Atlas may not search keeps the folder at the staging path from Atlas, and
// that folder may hold the copy from before the interrupted command, so sync
// stops until Atlas can read it. Any other failure, as a file in place of a
// folder or a Windows file ID that Atlas cannot read, keeps its own message
// and step.
function readStaging(
  root: PathValue,
  scope: SkillScope,
  journal: Journal,
): boolean {
  try {
    return copiedStaging(journal)
  } catch (error) {
    const { transaction, staging } = journal
    const kind = transaction.removal ? 'removal' : 'install'

    const broken = transaction.removal
      ? undefined
      : brokenRoute(root, scope, journal)

    if (broken !== undefined) throw new BrokenRoute(broken, { cause: error })
    if (!isAccessDenied(error)) throw error

    throw new Error(
      `Atlas cannot read the staging folder ${portablePath(staging)} from an interrupted ${kind}. That folder may hold the skill copy from before the ${kind}. Atlas keeps the record and stops on every rerun. Give Atlas access to every folder along that path. ${syncStep(scope)}`,
      { cause: error },
    )
  }
}
