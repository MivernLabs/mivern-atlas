import { join, dirname, basename } from 'node:path'
import { readdirSync, rmdirSync } from 'node:fs'
import {
  portablePath,
  type PathValue,
  type DestinationPlan,
  stat,
  fileIdentity,
  readBytes,
  writePath,
  renameDirectoryNoReplace,
  replaceFile,
} from '../files/index.ts'
import {
  type Journal,
  transactionRecords,
  transactionId,
  readTransaction,
  transactionPaths,
  checkJournal,
  removeJournal,
} from './transactions.ts'
import {
  type SkillRoute,
  decodeRoute,
  checkSkillRoute,
  skillDestination,
} from './routes.ts'
import { type SkillScope } from './state/index.ts'
import { matchesTree, snapshot, removeTree } from './transaction-tree.ts'
import { marker } from './resources.ts'
import { markerText, verifiedCopy } from './ownership.ts'

export type Recovery = Journal & {
  route: SkillRoute
  staging: string
  backup?: string
  published?: boolean
  adopted?: boolean
}

export function stageRoute(route: SkillRoute, stage: string): SkillRoute {
  return {
    requested: join(dirname(route.requested), basename(stage)),
    destination: stage,
  }
}

export function planRecovery(
  root: PathValue,
  scope: SkillScope,
  destinations: DestinationPlan,
): Recovery[] {
  const user = scope === 'user'
  const recoveries: Recovery[] = []

  for (const record of transactionRecords(root)) {
    const id = basename(record, '.json')

    if (!transactionId.test(id))
      throw new Error(
        `Invalid skill transaction name ${portablePath(record)}. Inspect it before running Atlas.`,
      )

    const transaction = readTransaction(record)
    const route = decodeRoute(root, scope, transaction.name, transaction.route)
    const { staging, backup } = transactionPaths(root, scope, route, id)

    if (
      join(root.resolved, transaction.staging) !== staging ||
      join(root.resolved, transaction.backup) !== backup
    ) {
      throw new Error(
        `Unexpected paths in skill transaction ${portablePath(record)}. Inspect it before running Atlas.`,
      )
    }

    checkSkillRoute(root, scope, route)
    const stage = stageRoute(route, staging)
    destinations.add(stage.requested, stage.destination)

    skillDestination(root, scope, stage, [
      'staged/SKILL.md',
      'previous/SKILL.md',
    ])

    const entry = { record, transaction, route, staging }
    const recovery = inspectTransaction(entry, user)

    if (
      recovery.backup &&
      recoveries.some(
        (prior) =>
          prior.backup && prior.route.destination === route.destination,
      )
    ) {
      throw new Error(
        `Multiple interrupted backups exist for ${portablePath(route.destination)}. Restore the intended copy before running Atlas.`,
      )
    }

    recoveries.push(recovery)
  }

  return recoveries
}

export function recoveryMessage(
  { transaction, staging, route, backup, published }: Recovery,
  dryRun: boolean,
): string {
  if (transaction.adoption) {
    return `${dryRun ? 'Would verify' : 'Verified'} interrupted skill adoption at ${portablePath(route.destination)}. Rerun atlas skill add if the selection was not saved.`
  }

  if (published)
    return `${dryRun ? 'Would recover' : 'Recovered'} recorded skill publication at ${portablePath(route.destination)}.`

  return backup
    ? `${dryRun ? 'Would restore' : 'Restored'} interrupted skill backup to ${portablePath(route.destination)}.`
    : `${dryRun ? 'Would clean' : 'Cleaned'} recorded skill staging at ${portablePath(staging)}.`
}

export function inspectTransaction(entry: Recovery, user: boolean): Recovery {
  const { record, transaction, staging, route } = entry
  const { destination } = route

  const fail = () =>
    new Error(
      `Unexpected or modified content in skill transaction ${portablePath(record)}. Inspect ${portablePath(staging)} and ${portablePath(destination)} for manual recovery.`,
    )

  if (transaction.adoption) {
    if (stat(staging)) throw fail()

    const { tree, source, sha256, revision } = transaction.adoption

    if (matchesTree(destination, tree)) return entry
    if (fileIdentity(destination) !== tree[0]?.identity) throw fail()

    const ownership = readBytes(join(destination, marker))
    const actual = snapshot(destination).filter(({ path }) => path !== marker)

    if (
      !ownership?.equals(
        Buffer.from(markerText({ source, revision, sha256 })),
      ) ||
      JSON.stringify(actual) !== JSON.stringify(tree)
    )
      throw fail()

    return { ...entry, adopted: true }
  }

  const { publication, previous, identity } = transaction

  const published =
    publication !== undefined && matchesTree(destination, publication.tree)

  if (
    publication &&
    fileIdentity(destination) === publication.tree[0]?.identity &&
    !published
  )
    throw fail()

  if (!stat(staging)) {
    if (publication && !transaction.cleaning) throw fail()

    return { ...entry, published }
  }

  if (!stat(staging)?.isDirectory() || fileIdentity(staging) !== identity)
    throw fail()

  const staged = join(staging, 'staged')
  const backup = join(staging, 'previous')
  const children = readdirSync(staging)

  if (children.some((name) => name !== 'staged' && name !== 'previous'))
    throw fail()
  if (
    children.includes('staged') &&
    !matchesTree(staged, published ? previous : publication?.tree)
  )
    throw fail()
  if (children.includes('previous') && !matchesTree(backup, previous))
    throw fail()
  if (children.includes('previous') && children.includes('staged') && published)
    throw fail()
  if (
    publication &&
    !transaction.cleaning &&
    (!published
      ? !children.includes('staged')
      : previous && children.length === 0)
  )
    throw fail()

  if (children.includes('previous') && !published) {
    if (stat(destination) || !children.includes('staged')) throw fail()

    return { ...entry, backup, published }
  }

  if (
    !published &&
    children.includes('staged') &&
    previous &&
    !matchesTree(destination, previous)
  )
    throw fail()
  if (published && !verifiedCopy(destination, publication.sha256, user))
    throw fail()

  return { ...entry, published }
}

export function cleanTransaction(
  root: PathValue,
  scope: SkillScope,
  entry: Recovery,
): void {
  writePath(root, entry.staging, false)
  checkJournal(root, entry)

  const verified = inspectTransaction(
    { ...entry, backup: undefined, published: undefined, adopted: undefined },
    scope === 'user',
  )

  const { staging, transaction, route } = verified

  if (verified.backup) {
    checkSkillRoute(root, scope, route)

    if (stat(route.destination))
      throw new Error(
        `${portablePath(route.destination)} appeared during skill recovery. Rerun the command.`,
      )

    renameDirectoryNoReplace(verified.backup, route.destination)
  }

  if (stat(staging)) {
    transaction.cleaning = true
    replaceFile(entry.record, JSON.stringify(transaction) + '\n')
    const staged = join(staging, 'staged')
    const backup = join(staging, 'previous')

    if (fileIdentity(staging) !== transaction.identity) {
      throw new Error(
        `Skill staging directory ${portablePath(staging)} changed. Inspect it for manual recovery.`,
      )
    }

    if (stat(staged))
      removeTree(
        staged,
        (verified.published
          ? transaction.previous
          : transaction.publication?.tree)!,
      )
    if (verified.published && stat(backup))
      removeTree(backup, transaction.previous!)

    rmdirSync(staging)
  }

  if (!verified.published && !verified.adopted) removeJournal(root, entry)
}

export function recoverSkills(
  root: PathValue,
  scope: SkillScope,
  recoveries: Recovery[],
): string[] {
  return recoveries.map((entry) => {
    checkSkillRoute(root, scope, entry.route)
    cleanTransaction(root, scope, entry)

    return recoveryMessage(entry, false)
  })
}
