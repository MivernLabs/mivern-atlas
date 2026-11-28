import { join } from 'node:path'
import { rmdirSync, rmSync } from 'node:fs'
import {
  type PathValue,
  DestinationPlan,
  portablePath,
  fileIdentity,
} from '../files/index.ts'
import { SkillState, type SkillScope } from './state/index.ts'
import { checkSkillRoute, scopeDirectory } from './routes.ts'
import {
  type Recovery,
  planRecovery,
  recoveryMessage,
  recoverSkills,
} from './recovery.ts'
import { removeJournal } from './transactions.ts'
import { marker } from './resources.ts'
import { markAdopted } from './ownership.ts'
import { type RemovalJournal, journalRemoval } from './remove-copy.ts'
import { applyRemoval, removalMessage } from './remove-finish.ts'
import { withManifestLock } from './install.ts'
import {
  type RemoveOptions,
  type RemovalPlan,
  type KeptCopy,
  planRemoval,
} from './remove-plan.ts'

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

  if (options.dryRun) {
    const recoveries = planRecovery(
      scope,
      options.scope,
      new DestinationPlan(scope),
    )

    const messages = recoveries.map((entry) => recoveryMessage(entry, true))
    const finished = finishedRemoval(ledger, name, options, recoveries)

    if (finished) return [...messages, finished].join('\n')

    const plan = planRemoval(root, scope, ledger, name, options)

    return [
      ...messages,
      ...plan.copies.map(
        ({ destination }) =>
          `Would remove skill copy at ${portablePath(destination)}.`,
      ),
      ...plan.kept.map((entry) => keptMessage(entry, true)),
      ...plan.messages,
      plan.summary.replace(/^Removed/, 'Would remove'),
    ].join('\n')
  }

  return withManifestLock(scope, options.scope === 'user', () =>
    ledger.withWrite(async () => {
      const recoveries = planRecovery(
        scope,
        options.scope,
        new DestinationPlan(scope),
      )

      checkInterruptedInstall(name, recoveries)

      const recovered = recoverSkills(scope, options.scope, recoveries)
      const finished = finishedRemoval(ledger, name, options, recoveries)

      if (finished) return [...recovered, finished].join('\n')

      const plan = planRemoval(root, scope, ledger, name, options)
      const journals = journalCopies(scope, options.scope, name, plan, hooks)

      // A kept copy loses the ownership file, or gains its origin field,
      // before the state changes. If the removal stops here, the skill stays
      // selected and sync adopts the copy again.
      unmarkKeptCopies(scope, options.scope, plan)

      ledger.writeRemoval(plan.state, hooks.afterSelections)
      hooks.afterWrite?.()

      const removed = journals.map((journal) => {
        const step = applyRemoval(scope, options.scope, journal, {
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
        ...plan.messages,
        plan.summary,
      ].join('\n')
    }),
  )
}

// The summary of a removal that recovery has just finished, when the command
// asks for that same removal. Its state was already written, so a rerun
// reports success instead of a skill that is not installed.
function finishedRemoval(
  ledger: SkillState,
  name: string,
  { hosts }: RemoveOptions,
  recoveries: Recovery[],
): string | undefined {
  const resumed = recoveries.some(
    ({ transaction, removal }) =>
      transaction.name === name && removal && removal.action !== 'discard',
  )

  if (!resumed) return undefined

  const { selections, pins } = ledger.read()

  const selection = Object.hasOwn(selections, name)
    ? selections[name]
    : undefined

  if (!selection && !Object.hasOwn(pins, name))
    return `Removed skill ${name} from its selection and lock.`

  if (
    selection &&
    hosts !== undefined &&
    selection.hosts.length > 0 &&
    hosts.every((host) => !selection.hosts.includes(host))
  )
    return `Removed ${hosts.join(', ')} from skill ${name}. It stays selected for ${selection.hosts.join(', ')}.`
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
  { copy, reason, unmark, relabel }: KeptCopy,
  dryRun: boolean,
) {
  const kept = `${dryRun ? 'Would keep' : 'Kept'} skill copy at ${portablePath(copy.destination)} because ${reason}.`

  if (relabel)
    return `${kept} ${dryRun ? 'Would record' : 'Recorded'} in its ${marker} file that Atlas adopted it.`

  if (!unmark) return kept

  return `${kept} ${dryRun ? 'Would remove' : 'Removed'} the ${marker} file that Atlas added to it.`
}

function unmarkKeptCopies(
  scope: PathValue,
  scopeType: SkillScope,
  plan: RemovalPlan,
): void {
  for (const { copy, unmark, relabel } of plan.kept) {
    if (!unmark && !relabel) continue

    checkSkillRoute(scope, scopeType, copy)

    if (!plan.markerOwned(copy))
      throw new Error(
        `Skill copy at ${portablePath(copy.destination)} changed during removal. Rerun the command.`,
      )

    if (relabel) markAdopted(copy.destination, scopeType === 'user')
    else rmSync(join(copy.destination, marker))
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
