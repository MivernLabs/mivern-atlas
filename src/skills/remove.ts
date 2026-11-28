import { rmdirSync } from 'node:fs'
import {
  type PathValue,
  DestinationPlan,
  portablePath,
  fileIdentity,
} from '../files/index.ts'
import { SkillState, type SkillScope } from './state/index.ts'
import { scopeDirectory } from './routes.ts'
import { planRecovery, recoveryMessage, recoverSkills } from './recovery.ts'
import { removeJournal } from './transactions.ts'
import {
  type RemovalJournal,
  journalRemoval,
  applyRemoval,
} from './remove-copy.ts'
import { withManifestLock } from './install.ts'
import {
  type RemoveOptions,
  type RemovalPlan,
  planRemoval,
} from './remove-plan.ts'

// Tests use these to interrupt a removal after each step.
export type RemovalHooks = {
  afterJournal?: (journal: RemovalJournal) => void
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

      if (
        recoveries.some(
          ({ transaction, published, adopted }) =>
            transaction.name === name && (published || adopted),
        )
      ) {
        throw new Error(
          `Skill "${name}" has an interrupted install. Run atlas sync in the same scope, then rerun the command.`,
        )
      }

      const recovered = recoverSkills(scope, options.scope, recoveries)
      const plan = planRemoval(root, scope, ledger, name, options)
      const journals = journalCopies(scope, options.scope, name, plan, hooks)

      ledger.write(plan.state)
      hooks.afterWrite?.()

      for (const journal of journals)
        applyRemoval(scope, options.scope, journal, hooks.afterRemove)

      return [
        ...recovered,
        ...plan.copies.map(
          ({ destination }) =>
            `Removed skill copy at ${portablePath(destination)}.`,
        ),
        ...plan.messages,
        plan.summary,
      ].join('\n')
    }),
  )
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
