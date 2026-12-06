import {
  type ProjectContext,
  destination,
  label,
  scopeFlags,
} from '../context.ts'
import { errorMessage, isProgrammingError } from '../../errors/index.ts'
import { checkGithubInterrupt } from '../../github/index.ts'
import { type RegisteredHost } from '../../hosts/index.ts'
import { atomicNoReplaceAvailable, stat } from '../../files/index.ts'
import {
  type SkillSyncPlan,
  skillDiagnostics,
  skillStateStop,
} from '../../skills/index.ts'
import { type Diagnostic, diagnostic } from '../../output/index.ts'
import { type SyncStops } from './sync-stops.ts'

// guidancePlan is sync's own guidance plan. Skill planning runs only when no
// stop before it, including one in the skill state, stops sync.
export async function checkSkills(
  context: ProjectContext,
  selected: RegisteredHost['id'][],
  guidancePlan: SkillSyncPlan,
  stops: SyncStops,
): Promise<Diagnostic[]> {
  checkGithubInterrupt()

  const diagnostics: Diagnostic[] = []

  try {
    const state = stat(
      context.scope === 'user'
        ? destination(context, context.directory)
        : context.directory,
    )

    if (!state || state.isDirectory())
      diagnostics.push(
        ...(await checkSkillState(context, selected, guidancePlan, stops)),
      )
  } catch (error) {
    checkGithubInterrupt()

    if (isProgrammingError(error)) throw error

    diagnostics.push(diagnostic('fail', 'skills', errorMessage(error)))
  }

  checkGithubInterrupt()

  if (!atomicNoReplaceAvailable()) {
    diagnostics.push(
      diagnostic(
        'warn',
        'skills',
        'This system has no atomic no-replace rename. Atlas checks each skill destination before it publishes, and a folder created after that check is replaced only when it is empty.',
      ),
    )
  }

  return diagnostics
}

// Sync reads the skill state before it takes the write locks and stops on
// any state it cannot read. Doctor's guidance check reports personal
// atlas.json, and the journal scan reports an unreadable record.
async function checkSkillState(
  context: ProjectContext,
  selected: RegisteredHost['id'][],
  guidancePlan: SkillSyncPlan,
  stops: SyncStops,
): Promise<Diagnostic[]> {
  const stateStop = skillStateStop(
    context.cwd,
    context.scope,
    context.homeOverride,
  )

  if (stateStop?.step === 'profile') {
    stops.stop('profile', label(context, context.manifest))

    return []
  }

  // The journal scan reports a journal stop with its own wording.
  if (stateStop?.step === 'files')
    stops.stop('skill-files', stateStop.file, errorMessage(stateStop.error))

  if (stateStop?.step === 'journals')
    stops.stop('journal-access', stateStop.file)

  const stopRow = () =>
    stateStop === undefined
      ? []
      : [diagnostic('fail', stateStop.file, errorMessage(stateStop.error))]

  if (stateStop?.step === 'files') return stopRow()

  let skills

  try {
    skills = await skillDiagnostics(
      context.root,
      { scope: context.scope, flags: scopeFlags(context) },
      selected,
      context.homeOverride,
      context.cwd,
      stops.skillPlan(guidancePlan),
    )
  } catch (error) {
    // A journal folder that sync cannot read stops the journal scan too.
    if (stateStop !== undefined && !isProgrammingError(error)) return stopRow()

    throw error
  }

  // Skill doctor reports its stops in the order sync reaches them.
  for (const {
    stage,
    file,
    message,
    cause,
    name,
    origin,
    recovery,
  } of skills.stops)
    stops.stop(stage, file, message, { cause, name, origin, recovery })

  // A guidance plan that stopped on a journal or route skill doctor did not
  // report still names a stop.
  const reportsPaths = skills.stops.some(({ stage }) => stage === 'skill-paths')

  if (skills.guidanceStop !== undefined && !reportsPaths)
    stops.stop('skill-paths', skills.guidanceStop)

  // The journal scan reports an unreadable record, also as a later stop.
  const reported = skills.diagnostics.some(
    (item) => item.file === stateStop?.file,
  )

  return [...skills.diagnostics, ...(reported ? [] : stopRow())]
}
