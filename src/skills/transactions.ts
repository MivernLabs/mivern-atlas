import { join, dirname, basename } from 'node:path'
import { readdirSync, rmSync } from 'node:fs'
import {
  portablePath,
  type PathValue,
  atlasDirectory,
  writePath,
  stat,
  readBytes,
} from '../files/index.ts'
import {
  type InstallPath,
  type SkillScope,
  installPath,
  statePath,
} from './state/index.ts'
import { type Tree, validTree } from './transaction-tree.ts'
import { type SkillRoute } from './routes.ts'
import { type Recovery } from './recovery.ts'

export const stagingPrefix = '.atlas-staging-'

export const legacyStagingPrefix = '.atlas-skill-'

export const transactionId =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/

export type SkillTransaction = {
  name: string
  route: InstallPath
  staging: string
  backup: string
  identity?: string
  previous?: Tree
  cleaning?: true
  removal?: true
  publication?: {
    tree: Tree
    source: string
    sha256: string
    revision?: string
    adopted: boolean
    markedBeforeAdoption?: boolean
  }
  adoption?: { tree: Tree; source: string; sha256: string; revision?: string }
}

export type Journal = { record: string; transaction: SkillTransaction }

function transactionDirectory(root: PathValue) {
  const state = atlasDirectory(root.resolved)
  const path = join(state, 'skill-transactions')
  writePath(root, path, false)

  if (stat(path) && !stat(path)?.isDirectory())
    throw new Error(`${portablePath(path)} must be a real directory.`)

  return path
}

export function transactionPaths(
  root: PathValue,
  scope: SkillScope,
  route: SkillRoute,
  id: string,
) {
  const directory = transactionDirectory(root)

  const staging = join(
    dirname(route.destination),
    `${stagingPrefix}${basename(route.destination)}.${id}`,
  )

  return {
    record: join(directory, `${id}.json`),
    staging,
    backup: join(staging, 'previous'),
  }
}

export function readTransaction(file: string): SkillTransaction {
  const data = JSON.parse(readBytes(file)?.toString('utf8') ?? 'null')

  if (
    !data ||
    typeof data.name !== 'string' ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(data.name) ||
    !installPath(data.route) ||
    !statePath(data.staging) ||
    !statePath(data.backup) ||
    (data.identity !== undefined && typeof data.identity !== 'string') ||
    (data.previous !== undefined && !validTree(data.previous)) ||
    (data.cleaning !== undefined && data.cleaning !== true) ||
    (data.removal !== undefined &&
      (data.removal !== true ||
        !validTree(data.previous) ||
        data.publication !== undefined ||
        data.adoption !== undefined)) ||
    [data.publication, data.adoption].some(
      (copy) =>
        copy !== undefined &&
        (!copy ||
          !validTree(copy.tree) ||
          typeof copy.source !== 'string' ||
          !/^[a-f0-9]{64}$/.test(copy.sha256)),
    )
  ) {
    throw new Error(
      `Cannot verify skill transaction record ${portablePath(file)}. Inspect it before running Atlas.`,
    )
  }

  return data
}

export function transactionRecords(root: PathValue): string[] {
  const directory = transactionDirectory(root)

  if (!stat(directory)) return []

  return readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .map((name) => join(directory, name))
}

export function checkJournal(
  root: PathValue,
  { record, transaction }: Journal,
): string {
  const path = writePath(root, record, false)

  if (JSON.stringify(readTransaction(path)) !== JSON.stringify(transaction)) {
    throw new Error(
      `Skill transaction ${portablePath(record)} changed. Inspect it before running Atlas.`,
    )
  }

  return path
}

export function removeJournal(root: PathValue, entry: Journal): void {
  rmSync(checkJournal(root, entry))
}

export function finishTransactions(
  root: PathValue,
  completed: Journal[],
  recoveries: Recovery[],
): void {
  for (const entry of recoveries) {
    if (entry.published || entry.adopted) completed.push(entry)
  }

  for (const journal of completed) removeJournal(root, journal)
}
