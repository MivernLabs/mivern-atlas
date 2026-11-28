import { join } from 'node:path'
import { rmdirSync, rmSync } from 'node:fs'
import {
  type PathValue,
  DestinationPlan,
  portablePath,
  fileIdentity,
  planStateIgnore,
} from '../files/index.ts'
import { SkillState, type SkillScope } from './state/index.ts'
import { checkSkillRoute, scopeDirectory } from './routes.ts'
import { type Recovery, recoveryMessage, recoverSkills } from './recovery.ts'
import { planRecovery } from './plan-recovery.ts'
import { removeJournal } from './transactions.ts'
import { marker } from './resources.ts'
import { type RemovalJournal, journalRemoval } from './remove-copy.ts'
import { applyRemoval } from './remove-finish.ts'
import { removalMessage } from './remove-messages.ts'
import { withManifestLock } from './install.ts'
import {
  type RemoveOptions,
  type RemovalPlan,
  planRemoval,
} from './remove-plan.ts'
import { type KeptCopy } from './plan-copy-removal.ts'
import { removalReaders, removalContext } from './remove-candidates.ts'
import { selectedSources } from './kept-copy.ts'

// Tests use these to interrupt a removal after each step.
export type RemovalHooks = {
  afterStaging?: () => void
  afterJournal?: (journal: RemovalJournal) => void
  afterSelections?: () => void
  afterWrite?: () => void
  afterRemove?: (file: string) => void
}

export async function removeSkill(
  root: string,
  name: string,
  options: RemoveOptions,
  hooks: RemovalHooks = {},
): Promise<string> {
  const scope = scopeDirectory(root, options.scope, options.home)
  const ledger = new SkillState(scope, options.scope)
  const label = options.scope === 'user' ? 'profile' : 'project'

  // A name without a selection or lock entry is not a skill of this scope,
  // so the removal reads only that name's journals and leaves other skills'
  // journals for their own commands, even one it could not recover. An empty
  // result means there is nothing to remove.
  const recover = () => {
    const { state } = removalContext(scope, ledger, root, options)

    const known =
      Object.hasOwn(state.selections, name) || Object.hasOwn(state.pins, name)

    const recoveries = planRecovery(
      scope,
      options.scope,
      new DestinationPlan(scope),
      removalReaders(root, scope, ledger, options),
      {
        only: known ? undefined : name,
        loading: selectedSources(
          scope,
          options.scope === 'user',
          state.pins,
          state.selections,
        ),
      },
    )

    if (known) return recoveries

    return recoveries.length === 0 ? undefined : recoveries
  }

  const unknown = `Skill ${name} is not selected in ${options.scope === 'user' ? 'your personal profile' : 'this project'}. Nothing to remove.`

  if (options.dryRun) {
    const recoveries = recover()

    if (!recoveries) return unknown

    const messages = recoveries.map((entry) => recoveryMessage(entry, true))
    const plan = planRemoval(root, scope, ledger, name, options)

    if (plan.kind !== 'plan')
      return [...messages, finishedMessage(name, label, plan)].join('\n')

    return [
      ...messages,
      ...plan.copies.map(
        ({ destination }) =>
          `Would remove skill copy at ${portablePath(destination)}.`,
      ),
      ...plan.kept.map((entry) => keptMessage(entry, true)),
      ...absentMessages(name, plan.absent),
      plan.summary.replace(/^Removed/, 'Would remove'),
    ].join('\n')
  }

  return withManifestLock(scope, options.scope === 'user', () =>
    ledger.withWrite(async () => {
      const recoveries = recover()

      if (!recoveries) return unknown

      checkInterruptedInstall(name, recoveries)

      const recovered = recoverSkills(scope, options.scope, recoveries)
      const plan = planRemoval(root, scope, ledger, name, options)

      if (plan.kind !== 'plan')
        return [...recovered, finishedMessage(name, label, plan)].join('\n')

      // A scope set up by an older Atlas may not ignore skill-removals yet.
      planStateIgnore(scope.resolved, options.scope === 'user')?.()

      const journals = journalCopies(scope, options.scope, name, plan, hooks)

      // A kept copy loses the ownership file before the state changes. If
      // the removal stops here, the skill stays selected and sync adopts the
      // copy again.
      unmarkKeptCopies(scope, options.scope, plan)

      ledger.writeRemoval(plan.state, hooks.afterSelections)
      hooks.afterWrite?.()

      // The hosts that keep the skill, from the state just written. Each copy
      // reads their folders again right before Atlas deletes it.
      const readers = removalReaders(root, scope, ledger, options)

      const removed = journals.map((journal) => {
        const step = applyRemoval(scope, options.scope, journal, {
          readers,
          loading: plan.others,
          afterRemove: hooks.afterRemove,
        })

        return step.action === 'finish'
          ? `Removed skill copy at ${portablePath(journal.route.destination)}.`
          : removalMessage(journal, step, false)
      })

      return [
        ...recovered,
        ...removed,
        ...plan.kept.map((entry) => keptMessage(entry, false)),
        ...absentMessages(name, plan.absent),
        plan.summary,
      ].join('\n')
    }),
  )
}

// What a removal reports when nothing is left to remove, as when sync
// already finished an interrupted removal before this rerun.
function finishedMessage(
  name: string,
  label: string,
  plan: Exclude<ReturnType<typeof planRemoval>, RemovalPlan>,
): string {
  if (plan.kind === 'absent')
    return `Skill ${name} has no selection or lock entry in this ${label}, so its removal is complete.`

  const stays =
    plan.hosts.length > 0
      ? ` It stays selected for ${plan.hosts.join(', ')}.`
      : ''

  return `Skill ${name} is not selected for ${plan.absent.join(', ')}, so its removal for ${plan.absent.length > 1 ? 'them' : 'it'} is complete.${stays}`
}

function absentMessages(name: string, absent: string[]): string[] {
  return absent.length === 0
    ? []
    : [
        `Skill ${name} is not selected for ${absent.join(', ')}, so its removal for ${absent.length > 1 ? 'them' : 'it'} is complete.`,
      ]
}

// skill add marks an adopted copy before it saves the selection. Sync cannot
// save that selection, so the next step is to rerun skill add.
function checkInterruptedInstall(name: string, recoveries: Recovery[]): void {
  const interrupted = recoveries.find(
    ({ transaction, published, adopted }) =>
      transaction.name === name && (published || adopted),
  )

  if (!interrupted) return

  if (interrupted.adopted)
    throw new Error(
      `Skill "${name}" has an interrupted adoption at ${portablePath(interrupted.route.destination)}. Rerun atlas skill add with the same source and hosts to finish it, then rerun the command.`,
    )

  throw new Error(
    `Skill "${name}" has an interrupted install. Run atlas sync in the same scope, then rerun the command.`,
  )
}

function keptMessage(
  { copy, reason, unmark, editedMarker, advice }: KeptCopy,
  dryRun: boolean,
) {
  const kept = `${dryRun ? 'Would keep' : 'Kept'} skill copy at ${portablePath(copy.destination)} because ${reason}.`

  const ownership = unmark
    ? ` ${dryRun ? 'Would remove' : 'Removed'} the ${marker} file that Atlas added to it.`
    : editedMarker
      ? ` ${dryRun ? 'Would leave' : 'Left'} its ${marker} file because it differs from the file Atlas writes.`
      : ''

  return `${kept}${ownership}${advice ?? ''}`
}

// Removes the ownership file of each kept copy whose file still holds the
// bytes Atlas writes.
function unmarkKeptCopies(
  scope: PathValue,
  scopeType: SkillScope,
  plan: RemovalPlan,
): void {
  for (const { copy, unmark } of plan.kept) {
    if (!unmark) continue

    checkSkillRoute(scope, scopeType, copy)

    if (!plan.markerOwned(copy))
      throw new Error(
        `Skill copy at ${portablePath(copy.destination)} changed during removal. Rerun the command.`,
      )

    rmSync(join(copy.destination, marker))
  }
}

// Journals every copy before the state changes. When one copy fails its
// checks, the journals already written are withdrawn, since nothing moved.
function journalCopies(
  scope: PathValue,
  scopeType: SkillScope,
  name: string,
  plan: RemovalPlan,
  hooks: RemovalHooks,
): RemovalJournal[] {
  const journals: RemovalJournal[] = []

  try {
    for (const copy of plan.copies) {
      journals.push(
        journalRemoval({
          root: scope,
          scope: scopeType,
          name,
          route: copy,
          ownership: plan.ownership(copy),
          owned: () => plan.owned(copy),
          afterStaging: hooks.afterStaging,
        }),
      )

      hooks.afterJournal?.(journals.at(-1)!)
    }
  } catch (error) {
    for (const journal of journals) {
      if (fileIdentity(journal.staging) === journal.transaction.identity)
        rmdirSync(journal.staging)

      removeJournal(scope, journal)
    }

    throw error
  }

  return journals
}
