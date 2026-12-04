import { join } from 'node:path'
import { rmdirSync, rmSync } from 'node:fs'
import {
  mark,
  scopedCommand,
  scopedCommandWith,
  toned,
  type OutputLine,
} from '../../output/index.ts'
import {
  type PathValue,
  DestinationPlan,
  portablePath,
  fileIdentity,
  planStateIgnore,
} from '../../files/index.ts'
import {
  SkillState,
  type SkillScope,
  installRecords,
  matchingPin,
} from '../state/index.ts'
import { checkSkillRoute, scopeDirectory, selectionRoot } from '../routes.ts'
import { movedPackSources } from '../moved-sources.ts'
import {
  type Recovery,
  recoveryMessage,
  recoverSkill,
  planRecovery,
} from '../recovery/index.ts'
import { removeJournal } from '../transactions/index.ts'
import { marker } from '../resources.ts'
import { withManifestLock } from '../install/index.ts'
import { selectedSources } from '../kept-copy.ts'
import { type RemovalJournal, journalRemoval } from './copy.ts'
import { applyRemoval } from './finish.ts'
import {
  absentMessages,
  finishedMessage,
  keptMessage,
  removalMessage,
} from './messages.ts'
import { type RemoveOptions, type RemovalPlan, planRemoval } from './plan.ts'
import { removalReaders, removalContext } from './candidates.ts'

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
): Promise<OutputLine[]> {
  const scope = scopeDirectory(root, options.scope, options.home)
  const ledger = new SkillState(scope, options.scope)
  const label = options.scope === 'user' ? 'profile' : 'project'

  // A name without a selection or lock entry is not a skill of this scope,
  // so the removal reads only that name's journals and leaves other skills'
  // journals for their own commands, even one it could not recover. An empty
  // result means there is nothing to remove.
  const recover = () => {
    const { state } = removalContext(scope, ledger, root, options)

    const selection = Object.hasOwn(state.selections, name)
      ? state.selections[name]
      : undefined

    const pin = selection && matchingPin(state, name, selection)

    // Report a bad descriptor before recovery or removal changes state.
    if (selection && pin) {
      const user = options.scope === 'user'

      movedPackSources({
        root: user ? selectionRoot(scope, selection) : scope.written,
        selection,
        skill: pin,
        records: installRecords(state, name),
        home: user ? scope : undefined,
      })
    }

    const known = selection !== undefined || Object.hasOwn(state.pins, name)

    const recoveries = planRecovery(
      scope,
      options,
      new DestinationPlan(scope),
      removalReaders(root, scope, ledger, options),
      {
        state,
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

  const unknown: OutputLine = [
    'Skill ',
    mark('skill', name),
    ` is not selected in ${options.scope === 'user' ? 'your personal profile' : 'this project'}. Nothing to remove.`,
  ]

  if (options.dryRun) {
    const recoveries = recover()

    if (!recoveries) return [unknown]

    const messages = recoveries.map((entry) => {
      const line = recoveryMessage(entry, true, options.flags)
      options.onRecovery?.(line)

      return line
    })

    if (
      recoveries.some(
        ({ transaction, removal }) =>
          transaction.name === name && removal?.action === 'restore-source',
      )
    ) {
      return messages
    }

    const plan = planRemoval(root, scope, ledger, name, options)

    if (plan.kind !== 'plan')
      return [...messages, finishedMessage(name, label, plan)]

    return [
      ...messages,
      ...plan.copies.map(({ destination }) => [
        'Would remove skill copy at ',
        mark('path', portablePath(destination)),
        '.',
      ]),
      ...plan.kept.map((entry) => keptMessage(entry, true)),
      ...absentMessages(name, plan.absent),
      plan.summary,
    ]
  }

  return withManifestLock(scope, options.scope === 'user', (warned) =>
    ledger.withWrite(options.flags, warned, async () => {
      const recoveries = recover()

      if (!recoveries) return [unknown]

      checkInterruptedInstall(name, recoveries, options.flags)

      const recovered = recoveries.map((entry) => {
        const line = recoverSkill(scope, options, entry)
        options.onRecovery?.(line)

        return line
      })

      if (
        recoveries.some(
          ({ transaction, removal }) =>
            transaction.name === name && removal?.action === 'restore-source',
        )
      ) {
        return recovered
      }

      const plan = planRemoval(root, scope, ledger, name, options)

      if (plan.kind !== 'plan')
        return [...recovered, finishedMessage(name, label, plan)]

      // A scope set up by an older Atlas may not ignore skill-removals yet.
      planStateIgnore(scope.resolved, options.scope === 'user')?.apply()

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

      const removed = journals.map<OutputLine>((journal) => {
        const step = applyRemoval(scope, options, journal, {
          readers,
          loading: plan.others,
          afterRemove: hooks.afterRemove,
        })

        return step.action === 'finish'
          ? toned('success', [
              'Removed skill copy at ',
              mark('path', portablePath(journal.route.destination)),
              '.',
            ])
          : removalMessage(journal, step, false, options.flags)
      })

      return [
        ...recovered,
        ...removed,
        ...plan.kept.map((entry) => keptMessage(entry, false)),
        ...absentMessages(name, plan.absent),
        plan.summary,
      ]
    }),
  )
}

// skill add marks an adopted copy before it saves the selection. Sync cannot
// save that selection, so the next step is to rerun skill add.
function checkInterruptedInstall(
  name: string,
  recoveries: Recovery[],
  flags: string | undefined,
): void {
  const interrupted = recoveries.find(
    ({ transaction, published, adopted }) =>
      transaction.name === name && (published || adopted),
  )

  if (!interrupted) return

  if (interrupted.adopted) {
    const add = scopedCommandWith('atlas skill add', flags, [
      'the same source',
      'hosts',
    ])

    throw new Error(
      `Skill "${name}" has an interrupted adoption at ${portablePath(interrupted.route.destination)}. Rerun ${add} to finish it, then rerun the command.`,
    )
  }

  throw new Error(
    `Skill "${name}" has an interrupted install. Run ${scopedCommand('atlas sync', flags)}, then rerun the command.`,
  )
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

      removeJournal(scope, scopeType, journal)
    }

    throw error
  }

  return journals
}
