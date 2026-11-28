import {
  renameSync,
  mkdirSync,
  writeFileSync,
  chmodSync,
  rmdirSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import {
  portablePath,
  exchangeDirectories,
  type PathValue,
  renameDirectoryNoReplace,
  fileIdentity,
  stat,
  createFile,
  replaceFile,
  readOptional,
} from '../files/index.ts'
import { type SkillScope, type Skill } from './state/index.ts'
import { type InstallPlan } from './install-plan.ts'
import { markerText, verifiedUnmarked, verifiedCopy } from './ownership.ts'
import {
  type Journal,
  transactionPaths,
  type SkillTransaction,
  removeJournal,
} from './transactions.ts'
import {
  recordRoute,
  checkSkillRoute,
  planTarget,
  relativePath,
} from './routes.ts'
import { checkObsolete } from './retire.ts'
import { snapshot, matchesTree } from './transaction-tree.ts'
import { marker } from './resources.ts'
import { cleanTransaction } from './recovery.ts'
import { inspectTransaction } from './inspect-transaction.ts'
import { emptyFolder } from './remove-copy.ts'

export type BeforeSkillPublish = (staged: string, target: string) => void

export type PublicationHooks = {
  exchange?: typeof exchangeDirectories
  rename?: (from: string, to: string) => void
  beforeNoReplace?: (target: string) => void
  afterStaging?: () => void
  afterAdopt?: () => void
  afterRemove?: (file: string) => void
}

export function applyInstall(options: {
  root: PathValue
  scope: SkillScope
  plan: InstallPlan
  name: string
  skill: Skill
  sha256: string
  beforePublish?: BeforeSkillPublish
  hooks?: PublicationHooks
}): Journal[] {
  const { root, scope, plan, name, skill, sha256, beforePublish, hooks } =
    options

  const user = scope === 'user'
  const exchange = hooks?.exchange ?? exchangeDirectories
  const rename = hooks?.rename ?? renameSync

  const publish = (from: string, to: string) => {
    hooks?.beforeNoReplace?.(to)

    ;(hooks?.rename ?? renameDirectoryNoReplace)(from, to)
  }

  const copy = { source: skill.source, revision: skill.revision, sha256 }
  const completed: Journal[] = []

  for (const item of plan.items) {
    const base = dirname(item.destination)
    // A copy Atlas adopted keeps saying so through every update.
    const ownership = markerText({ ...copy, adopted: item.adopted })

    const remember = (identity?: string) =>
      plan.paths.push({
        ...recordRoute(root, item),
        identity,
        adopted: item.adopted || undefined,
        sha256: identity === undefined ? undefined : sha256,
        revision: identity === undefined ? undefined : skill.revision,
      })

    const check = () => {
      checkSkillRoute(root, scope, item)

      const action = planTarget({
        target: item.destination,
        skill,
        sha256,
        home: user ? root : undefined,
        legacySource: plan.legacySource,
        catalogRoot: plan.catalogRoot,
      })

      if (
        action !== item.action ||
        (item.identity !== undefined &&
          (fileIdentity(item.destination) !== item.identity ||
            !checkObsolete(
              item.destination,
              item.expected!,
              user ? root : undefined,
              plan,
            )))
      ) {
        throw new Error(
          `Skill destination "${portablePath(item.requested)}" changed during installation. Rerun the command.`,
        )
      }
    }

    check()

    if (item.action === 'current') {
      remember(item.identity)
      continue
    }

    const { record, staging, backup } = transactionPaths(
      root,
      scope,
      item,
      item.id!,
    )

    const staged = join(staging, 'staged')

    const transaction: SkillTransaction = {
      name,
      route: recordRoute(root, item),
      staging: relativePath(root, staging),
      backup: relativePath(root, backup),
    }

    if (
      stat(staging) ||
      !createFile(record, JSON.stringify(transaction) + '\n')
    ) {
      throw new Error(
        `Skill transaction path already exists at ${portablePath(staging)} or ${portablePath(record)}. Rerun the command.`,
      )
    }

    if (item.action === 'adopt') {
      transaction.adoption = { tree: snapshot(item.destination), ...copy }

      if (
        !verifiedUnmarked(item.destination, sha256, user) ||
        !matchesTree(item.destination, transaction.adoption.tree)
      ) {
        throw new Error(
          `Skill at ${portablePath(item.requested)} changed during adoption. Inspect ${portablePath(record)} before retrying.`,
        )
      }

      replaceFile(record, JSON.stringify(transaction) + '\n')
      checkSkillRoute(root, scope, item)

      if (
        !matchesTree(item.destination, transaction.adoption.tree) ||
        !createFile(join(item.destination, marker), ownership)
      ) {
        throw new Error(
          `Skill ownership at ${portablePath(item.requested)} changed during adoption. Inspect ${portablePath(record)} before retrying.`,
        )
      }

      hooks?.afterAdopt?.()
      inspectTransaction({ record, transaction, route: item, staging }, user)
      remember(transaction.adoption.tree[0]!.identity)
      completed.push({ record, transaction })
      continue
    }

    let moved = false
    let created = false

    try {
      mkdirSync(base, { recursive: true })
      mkdirSync(staging)
      created = true
      hooks?.afterStaging?.()
      transaction.identity = fileIdentity(staging)!
      replaceFile(record, JSON.stringify(transaction) + '\n')
      mkdirSync(staged)

      for (const file of skill.files) {
        const target = join(staged, file.path)
        mkdirSync(dirname(target), { recursive: true })

        writeFileSync(target, file.bytes, {
          flag: 'wx',
          mode: file.executable ? 0o755 : 0o644,
        })

        if (process.platform !== 'win32' && file.executable)
          chmodSync(target, 0o755)
      }

      writeFileSync(join(staged, marker), ownership, { flag: 'wx' })

      if (
        !verifiedCopy(staged, sha256, user) ||
        readOptional(join(staged, marker)) !== ownership
      ) {
        throw new Error(
          `Skill staging at ${portablePath(staging)} changed. Inspect ${portablePath(record)} before retrying.`,
        )
      }

      transaction.publication = {
        tree: snapshot(staged),
        ...copy,
        adopted: item.adopted,
      }

      if (item.action === 'update') {
        transaction.previous = snapshot(item.destination)
        check()
      }

      replaceFile(record, JSON.stringify(transaction) + '\n')
      beforePublish?.(staged, item.destination)
      check()
      inspectTransaction({ record, transaction, route: item, staging }, user)

      if (!matchesTree(staged, transaction.publication.tree) || stat(backup)) {
        throw new Error(
          `Skill staging at ${portablePath(staging)} changed during publication. Inspect its transaction before retrying.`,
        )
      }

      checkSkillRoute(root, scope, item)

      if (item.action === 'update') {
        if (exchange(staged, item.destination)) {
          remember(transaction.publication.tree[0]!.identity)
          completed.push({ record, transaction })
          continue
        }

        rename(item.destination, backup)
        moved = true
      }

      publish(staged, item.destination)
      moved = false
      remember(transaction.publication.tree[0]!.identity)
      completed.push({ record, transaction })
    } finally {
      if (moved) {
        if (stat(item.destination)) {
          throw new Error(
            `Skill destination ${portablePath(item.destination)} appeared during publication. Inspect the recorded backup at ${portablePath(backup)}.`,
          )
        }

        inspectTransaction({ record, transaction, route: item, staging }, user)
        publish(backup, item.destination)
      }

      if (transaction.identity)
        cleanTransaction(
          root,
          scope,
          { record, transaction, route: item, staging },
          hooks?.afterRemove,
        )
      else {
        // This run created the staging folder, so it removes it.
        if (created && emptyFolder(staging)) rmdirSync(staging)

        removeJournal(root, { record, transaction })
      }
    }
  }

  return completed
}
