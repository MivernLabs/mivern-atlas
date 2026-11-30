import { join } from 'node:path'
import { rmdirSync } from 'node:fs'
import {
  mark,
  toned,
  type OutputLine,
  type OutputPart,
} from '../../output/index.ts'
import {
  portablePath,
  type PathValue,
  stat,
  fileIdentity,
  writePath,
  renameDirectoryNoReplace,
  replaceFile,
} from '../../files/index.ts'
import { type Journal, checkJournal, removeJournal } from '../transactions.ts'
import { type SkillRoute, checkSkillRoute } from '../routes.ts'
import { type CommandScope } from '../command-scope.ts'
import { remainingTree, removeTree } from '../transaction-tree.ts'
import { moveInPlace } from '../install/index.ts'
import { type Readers } from '../readers.ts'
import {
  applyRemoval,
  type RemovalStep,
  removalMessage,
  discardMessage,
  copiedReason,
  removableStaging,
} from '../removal/index.ts'
import { removeUnfinished } from './unfinished.ts'
import { inspectTransaction } from './inspect.ts'
import { checkRecoveryRoute } from './route.ts'

export type Recovery = Journal & {
  route: SkillRoute
  staging: string
  backup?: string
  published?: boolean
  // An in-place update that moved some files. Recovery moves the rest.
  resume?: boolean
  // The command that deletes a folder recovery leaves, as a sentence.
  advice?: OutputPart[]
  // For a removal, the folders that hosts still selected for each skill read.
  readers?: Readers
  // For a removal, the source folders of the skills the scope selects or the
  // command loads.
  loading?: ReadonlySet<string>
  adopted?: boolean
  // An install journal whose staging folder came with a copied project or
  // profile. Recovery drops it.
  copied?: boolean
  removal?: RemovalStep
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

export function recoveryMessage(entry: Recovery, dryRun: boolean): OutputLine {
  const { transaction, staging, route, backup, published } = entry

  if (entry.removal) return removalMessage(entry, entry.removal, dryRun)

  const copy = mark('path', portablePath(route.destination))

  if (entry.copied)
    return discardMessage(
      [
        'the record of an interrupted install at ',
        copy,
        ` because ${copiedReason}`,
      ],
      entry,
      dryRun,
    )

  // Without a staging identity, Atlas cannot show that it created the folder
  // at the staging path, so recovery removes it only while it is empty.
  if (transaction.identity === undefined && !transaction.adoption)
    return discardMessage(
      ['the record of an interrupted install at ', copy],
      entry,
      dryRun,
    )

  if (entry.resume)
    return toned('success', [
      `${dryRun ? 'Would finish' : 'Finished'} interrupted in-place update of skill copy at `,
      copy,
      '.',
    ])

  if (transaction.adoption) {
    return toned('info', [
      `${dryRun ? 'Would verify' : 'Verified'} interrupted skill adoption at `,
      copy,
      '. Rerun ',
      mark('command', 'atlas skill add'),
      ' if the selection was not saved.',
    ])
  }

  if (published)
    return toned('success', [
      `${dryRun ? 'Would recover' : 'Recovered'} recorded skill publication at `,
      copy,
      '.',
    ])

  return toned(
    'success',
    backup
      ? [
          `${dryRun ? 'Would restore' : 'Restored'} interrupted skill backup to `,
          copy,
          '.',
        ]
      : [
          `${dryRun ? 'Would clean' : 'Cleaned'} recorded skill staging at `,
          mark('path', portablePath(staging)),
          '.',
        ],
  )
}

// Finishes or undoes a journal. For an install journal, returns what
// cleanup's own inspection found, which can differ from the plan when the
// staging folder changed while the command ran.
export function cleanTransaction(
  root: PathValue,
  command: CommandScope,
  entry: Recovery,
  afterRemove?: (file: string) => void,
): Recovery | undefined {
  const { scope } = command

  if (entry.transaction.removal) {
    applyRemoval(root, scope, entry, {
      readers: entry.readers ?? (() => new Set()),
      loading: entry.loading,
      planned: entry.removal,
      afterRemove,
    })

    return undefined
  }

  const planned = onlyDropped(entry.transaction, entry.copied === true)

  if (!planned) writePath(root, entry.staging, false)

  checkJournal(root, entry)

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
    scope === 'user',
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
    removeJournal(root, entry)

    if (removableStaging(staging)) rmdirSync(staging)

    return verified
  }

  if (verified.backup) {
    checkSkillRoute(root, scope, route)

    if (stat(route.destination))
      throw new Error(
        `${portablePath(route.destination)} appeared during skill recovery. Rerun the command.`,
      )

    renameDirectoryNoReplace(verified.backup, route.destination)
  }

  if (verified.resume) {
    checkSkillRoute(root, scope, route)
    moveInPlace(verified, staged)
  }

  // Without a staging identity, nothing was published, and any folder at the
  // staging path stays because Atlas cannot show that it created it.
  if (transaction.identity !== undefined && stat(staging)) {
    transaction.cleaning = true
    replaceFile(entry.record, JSON.stringify(transaction) + '\n')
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
    if (stat(staged) && stagedTree === undefined)
      removeUnfinished(staged, afterRemove)
    else if (stat(staged))
      removeTree(staged, remainingTree(staged, stagedTree!), afterRemove)
    if (verified.published && stat(backup))
      removeTree(
        backup,
        remainingTree(backup, transaction.previous!),
        afterRemove,
      )

    rmdirSync(staging)
  }

  // rmdir removes only an empty folder, so this keeps anything else at the
  // staging path of a journal without a staging identity.
  if (transaction.identity === undefined && removableStaging(staging))
    rmdirSync(staging)

  // A published or adopted journal stays until the command saves the skill
  // state. When the plan expected a dropped journal, the next sync finds the
  // publication and removes the journal.
  if (!verified.published && !verified.adopted) removeJournal(root, entry)

  return verified
}

export function recoverSkills(
  root: PathValue,
  command: CommandScope,
  recoveries: Recovery[],
): OutputLine[] {
  const { scope } = command

  return recoveries.map((entry) => {
    // applyRemoval checks a removal's route itself before it moves a copy.
    if (
      !entry.transaction.removal &&
      !onlyDropped(entry.transaction, entry.copied === true)
    )
      checkSkillRoute(root, scope, entry.route)

    // The message describes the staging folder as recovery found it.
    const message = recoveryMessage(entry, false)
    const verified = cleanTransaction(root, command, entry)

    // When cleanup's inspection found that the staging folder changed since
    // planning, the message says what cleanup did instead, without the
    // plan's advice for a folder it may no longer leave.
    if (verified === undefined || verified.copied === entry.copied)
      return message

    return recoveryMessage({ ...verified, advice: undefined }, false)
  })
}
