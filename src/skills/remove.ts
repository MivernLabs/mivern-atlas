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
import {
  type RemovalJournal,
  journalRemoval,
  applyRemoval,
} from './remove-copy.ts'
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

    const plan = planRemoval(root, scope, ledger, name, options)

    return [
      ...recoveries.map((entry) => recoveryMessage(entry, true)),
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
      const plan = planRemoval(root, scope, ledger, name, options)
      const journals = journalCopies(scope, options.scope, name, plan, hooks)

      // A kept copy loses the ownership file before the state changes. If the
      // removal stops here, the skill stays selected and sync adopts the copy
      // again.
      unmarkKeptCopies(scope, options.scope, plan)

      ledger.writeRemoval(plan.state, hooks.afterSelections)
      hooks.afterWrite?.()

      for (const journal of journals)
        applyRemoval(scope, options.scope, journal, hooks.afterRemove)

      return [
        ...recovered,
        ...plan.copies.map(
          ({ destination }) =>
            `Removed skill copy at ${portablePath(destination)}.`,
        ),
        ...plan.kept.map((entry) => keptMessage(entry, false)),
        ...plan.messages,
        plan.summary,
      ].join('\n')
    }),
  )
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

function keptMessage({ copy, reason, unmark }: KeptCopy, dryRun: boolean) {
  const kept = `${dryRun ? 'Would keep' : 'Kept'} skill copy at ${portablePath(copy.destination)} because ${reason}.`

  if (!unmark) return kept

  return `${kept} ${dryRun ? 'Would remove' : 'Removed'} the ${marker} file that Atlas added to it.`
}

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
