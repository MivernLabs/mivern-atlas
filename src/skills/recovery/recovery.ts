import { join } from 'node:path'
import {
  type CommandScope,
  type OutputLine,
  type OutputPart,
} from '../../output/index.ts'
import {
  portablePath,
  type PathValue,
  type RenameOptions,
  stat,
  fileIdentity,
  writePath,
} from '../../files/index.ts'
import {
  type Journal,
  checkJournal,
  writeJournal,
  forgetCopiedStaging,
  removeJournal,
  remainingTree,
  removeTree,
} from '../transactions/index.ts'
import { type SkillRoute, checkSkillRoute } from '../routes.ts'
import { moveInPlace } from '../install/index.ts'
import { type Readers } from '../readers.ts'
import { type SourceFolders } from '../source-holders.ts'
import { applyRemoval, type RemovalStep } from '../removal/index.ts'
import { removableStaging } from '../unproven-staging.ts'
import { moveStagingEntry, removeStagingFolder } from '../staging-cleanup.ts'
import { removeUnfinished } from './unfinished.ts'
import { inspectTransaction } from './inspect.ts'
import { checkRecoveryRoute } from './route.ts'
import { recoveryMessage } from './message.ts'

export type Recovery = Journal & {
  route: SkillRoute
  staging: string
  backup?: string
  published?: boolean
  // An in-place update that moved some files. Recovery moves the rest.
  resume?: boolean
  // Advice for an entry that stays when recovery drops its journal.
  advice?: OutputPart[]
  // For a removal, the folders that hosts still selected for each skill read.
  readers?: Readers
  // For a removal, the source folders of the skills the scope selects or the
  // command loads.
  loading?: SourceFolders
  adopted?: boolean
  // An install journal whose staging folder came with a copied project or
  // profile. Recovery drops it.
  copied?: boolean
  removal?: RemovalStep
  stagingCleanupOnly?: true
}

// Whether recovery only drops an install journal: one that never recorded
// its staging folder and adopted nothing, or one whose staging folder came
// with a copy of the project or profile. Recovery then touches nothing
// through the journal's route, so a link in the route does not stop it.
export function onlyDropped(
  transaction: Recovery['transaction'],
  copied: boolean,
): boolean {
  return (
    !transaction.removal &&
    ((transaction.identity === undefined && !transaction.adoption) || copied)
  )
}

// Finishes or undoes a journal. For an install journal, returns what
// cleanup's own inspection found, which can differ from the plan when the
// staging folder changed while the command ran.
// Test hooks: afterRemove runs after each removed file, and move replaces the
// platform and rename of the moves out of the staging folder.
export type RecoveryHooks = {
  afterRemove?: ((file: string) => void) | undefined
  move?: RenameOptions | undefined
}

export function cleanTransaction(
  root: PathValue,
  command: CommandScope,
  entry: Recovery,
  hooks: RecoveryHooks = {},
): Recovery | undefined {
  const { scope, flags } = command
  const { afterRemove, move } = hooks

  if (entry.transaction.removal) {
    applyRemoval(root, command, entry, {
      readers: entry.readers ?? (() => new Set()),
      loading: entry.loading,
      planned: entry.removal,
      afterRemove,
      move,
    })

    return undefined
  }

  const planned = onlyDropped(entry.transaction, entry.copied === true)

  if (!planned) writePath(root, entry.staging, false)

  checkJournal(root, scope, entry)

  // Cleanup trusts its own inspection over the plan, including whether the
  // staging folder came with a copy.
  const verified = inspectTransaction(
    {
      ...entry,
      backup: undefined,
      published: undefined,
      resume: undefined,
      adopted: undefined,
      copied: undefined,
    },
    command,
  )

  const { staging, transaction, route } = verified

  // The plan only dropped this journal and skipped the checks of the paths
  // that recovery moves files through, so cleanup makes them now.
  if (planned && !onlyDropped(transaction, verified.copied === true)) {
    checkRecoveryRoute(root, command, verified)
    writePath(root, staging, false)
  }

  const staged = join(staging, 'staged')

  // rmdir removes only an empty folder, so this keeps a copied staging
  // folder that holds anything.
  if (verified.copied) {
    let journal: Journal = entry

    if (removableStaging(staging)) {
      journal = forgetCopiedStaging(root, scope, journal)
      removeStagingFolder(staging, flags)
    }

    removeJournal(root, scope, journal)

    return verified
  }

  if (verified.backup) {
    checkSkillRoute(root, scope, route)

    if (stat(route.destination))
      throw new Error(
        `${portablePath(route.destination)} appeared during skill recovery. Rerun the command.`,
      )

    // Between busy attempts, inspectTransaction refuses a destination that
    // appeared, and names it with the manual recovery steps.
    moveStagingEntry(
      {
        from: verified.backup,
        to: route.destination,
        stagingEntry: verified.backup,
        flags,
        check: () => {
          checkJournal(root, scope, verified)
          checkSkillRoute(root, scope, route)

          const current = inspectTransaction(
            { ...verified, backup: undefined },
            command,
          )

          if (current.backup !== verified.backup)
            throw new Error(
              `Skill staging at ${portablePath(staging)} changed during recovery. Inspect its transaction before retrying.`,
            )
        },
      },
      move,
    )
  }

  if (verified.resume) {
    checkSkillRoute(root, scope, route)
    moveInPlace(verified, staged, () => checkSkillRoute(root, scope, route))
  }

  // Without a staging identity, nothing was published, and any folder at the
  // staging path stays because Atlas cannot show that it created it.
  if (transaction.identity !== undefined && stat(staging)) {
    writeJournal(verified, { ...transaction, cleaning: true })
    const backup = join(staging, 'previous')

    if (fileIdentity(staging) !== transaction.identity) {
      throw new Error(
        `Skill staging directory ${portablePath(staging)} changed. Inspect it for manual recovery.`,
      )
    }

    // After an exchange, the staged folder holds the copy it replaced. After
    // an in-place update, it holds the folders the moved files left.
    const stagedTree =
      verified.published && !transaction.inPlace
        ? transaction.previous
        : transaction.publication?.tree

    // inspectTransaction verified what remains, including after an
    // interrupted cleanup, so removal skips entries already gone.
    if (stat(staged)) {
      if (stagedTree === undefined) removeUnfinished(staged, flags, afterRemove)
      else {
        removeTree(staged, remainingTree(staged, stagedTree), {
          flags,
          afterRemove,
        })
      }
    }

    if (verified.published && stat(backup)) {
      removeTree(backup, remainingTree(backup, transaction.previous!), {
        flags,
        afterRemove,
      })
    }

    removeStagingFolder(staging, flags)
  }

  // rmdir removes only an empty folder, so this keeps anything else at the
  // staging path of a journal without a staging identity.
  if (transaction.identity === undefined && removableStaging(staging)) {
    removeStagingFolder(staging, flags)
  }

  // A published or adopted journal stays until the command saves the skill
  // state. When the plan expected a dropped journal, the next sync finds the
  // publication and removes the journal.
  if (!verified.published && !verified.adopted)
    removeJournal(root, scope, entry)

  return verified
}

export function recoverSkills(
  root: PathValue,
  command: CommandScope,
  recoveries: Recovery[],
  hooks: RecoveryHooks = {},
): OutputLine[] {
  return recoveries.map((entry) => recoverSkill(root, command, entry, hooks))
}

export function recoverSkill(
  root: PathValue,
  command: CommandScope,
  entry: Recovery,
  hooks: RecoveryHooks = {},
): OutputLine {
  const { scope, flags } = command

  // applyRemoval checks a removal's route itself before it moves a copy.
  if (
    !entry.transaction.removal &&
    !onlyDropped(entry.transaction, entry.copied === true)
  )
    checkSkillRoute(root, scope, entry.route)

  // The message describes the staging folder as recovery found it.
  const message = recoveryMessage(entry, false, flags)
  const verified = cleanTransaction(root, command, entry, hooks)

  // When cleanup's inspection found that the staging folder changed since
  // planning, the message says what cleanup did instead, without the
  // plan's advice for a folder it may no longer leave.
  if (verified === undefined || verified.copied === entry.copied) return message

  return recoveryMessage({ ...verified, advice: undefined }, false, flags)
}
