// Keep the publication state machine together because rollback and cleanup share its journal and staging identity.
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
  retryRename,
  type RenameOptions,
  fileIdentity,
  stat,
  createFile,
  readBytes,
} from '../../files/index.ts'
import { errorMessage } from '../../errors/index.ts'
import { type SkillScope, type Skill } from '../state/index.ts'
import { markerText, pinnedFiles, checkObsolete } from '../ownership.ts'
import {
  type Journal,
  writeJournal,
  transactionPaths,
  type SkillTransaction,
  removeJournal,
  snapshot,
  matchesTree,
  matchCopyTree,
} from '../transactions/index.ts'
import { recordRoute, checkSkillRoute, relativePath } from '../routes.ts'
import {
  collectLocal,
  digest,
  marker,
  matchingCopy,
  UnsupportedSkillResource,
} from '../resources.ts'
import { cleanTransaction, inspectTransaction } from '../recovery/index.ts'
import { emptyFolder } from '../removal/index.ts'
import { planTarget } from './target.ts'
import { type InstallPlan } from './plan.ts'
import { installRecord } from './record.ts'
import { checkInPlace, moveInPlace } from './in-place.ts'

export type BeforeSkillPublish = (staged: string, target: string) => void

export type PublicationHooks = RenameOptions & {
  exchange?: typeof exchangeDirectories
  beforeNoReplace?: (target: string) => void
  afterStaging?: () => void
  afterStagedFile?: (file: string) => void
  afterAdopt?: () => void
  afterMove?: (file: string) => void
  afterRemove?: (file: string) => void
}

export function applyInstall(options: {
  root: PathValue
  scope: SkillScope
  flags: string | undefined
  plan: InstallPlan
  name: string
  skill: Skill
  sha256: string
  beforePublish?: BeforeSkillPublish
  hooks?: PublicationHooks
}): Journal[] {
  const { root, scope, flags, plan, name, skill, sha256 } = options
  const { beforePublish, hooks } = options

  const user = scope === 'user'
  const exchange = hooks?.exchange ?? exchangeDirectories
  const rename = hooks?.rename ?? renameSync

  const publish = (from: string, to: string, check: () => void): void => {
    const move = hooks?.rename ?? renameDirectoryNoReplace
    let attempted = false

    retryRename(
      () => move(from, to),
      () => {
        check()

        if (!attempted) {
          attempted = true
          hooks?.beforeNoReplace?.(to)
        }

        return true
      },
      { platform: hooks?.platform },
    )
  }

  const copy = { source: skill.source, revision: skill.revision, sha256 }
  const completed: Journal[] = []

  for (const item of plan.items) {
    const base = dirname(item.destination)
    const ownership = markerText(copy)
    // Atlas updates a copy it adopted inside the user's folder.
    const inPlace = item.action === 'update' && item.adopted

    const remember = (identity?: string) =>
      plan.paths.push(installRecord(root, item, copy, identity))

    const check = () => {
      checkSkillRoute(root, scope, item)

      const { expected, editedMarker } = item

      const action = planTarget({
        route: item,
        skill,
        sha256,
        root,
        previous: expected,
        installs: plan.installs,
        sources: plan.sources,
        loadedSources: plan.loadedSources,
        locked: plan.locked,
        recorded:
          expected !== undefined && editedMarker !== undefined
            ? { pin: expected, identity: editedMarker }
            : undefined,
        flags,
        home: user ? root : undefined,
        legacySource: plan.legacySource,
        catalogRoot: plan.catalogRoot,
        moved: plan.moved,
      })

      if (
        action !== item.action ||
        (item.identity !== undefined &&
          (fileIdentity(item.destination) !== item.identity ||
            !checkObsolete(
              item.destination,
              item.expected!,
              user ? root : undefined,
              { ...plan, root },
            )))
      ) {
        throw new Error(
          `Skill destination "${portablePath(item.requested)}" changed during installation. Rerun the command.`,
        )
      }
    }

    check()

    if (item.action === 'current') {
      remember(item.identity ?? item.editedMarker)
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
      updating: item.action === 'update',
      staging: relativePath(root, staging),
      backup: relativePath(root, backup),
    }

    const journal: Journal = { record, transaction }

    if (
      stat(staging) ||
      !createFile(record, JSON.stringify(transaction) + '\n')
    ) {
      throw new Error(
        `Skill transaction path already exists at ${portablePath(staging)} or ${portablePath(record)}. Rerun the command.`,
      )
    }

    if (item.action === 'adopt') {
      const caches = matchingCopy(
        item.destination,
        sha256,
        'adopt',
        user,
        () => new Set(skill.files.map(({ path }) => path)),
      )

      if (caches === undefined) {
        throw new Error(
          `Skill at ${portablePath(item.requested)} changed during adoption. Inspect ${portablePath(record)} before retrying.`,
        )
      }

      const adoption = { tree: snapshot(item.destination, caches), ...copy }
      writeJournal(journal, { ...transaction, adoption })
      checkSkillRoute(root, scope, item)

      if (
        !matchCopyTree(item.destination, adoption.tree) ||
        !createFile(join(item.destination, marker), ownership)
      ) {
        throw new Error(
          `Skill ownership at ${portablePath(item.requested)} changed during adoption. Inspect ${portablePath(record)} before retrying.`,
        )
      }

      hooks?.afterAdopt?.()

      inspectTransaction(
        { record, transaction, route: item, staging },
        { scope, flags },
      )

      remember(adoption.tree[0]!.identity)
      completed.push({ record, transaction })
      continue
    }

    let moved = false
    // The identity of the staging folder this run created, read before any
    // other step so a folder that replaces it is never taken for it.
    let created: string | undefined

    let failure: { error: unknown } | undefined

    try {
      mkdirSync(base, { recursive: true })
      mkdirSync(staging)
      created = fileIdentity(staging)!
      hooks?.afterStaging?.()

      writeJournal(journal, {
        ...transaction,
        identity: created,
        files: [...skill.files.map((file) => file.path), marker],
      })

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

        hooks?.afterStagedFile?.(target)
      }

      writeFileSync(join(staged, marker), ownership, { flag: 'wx' })
      hooks?.afterStagedFile?.(join(staged, marker))

      if (
        !verifiedStaging(staged, sha256, user) ||
        readBytes(join(staged, marker))?.equals(Buffer.from(ownership)) !== true
      ) {
        throw new Error(
          `Skill staging at ${portablePath(staging)} changed. Inspect ${portablePath(record)} before retrying.`,
        )
      }

      // These checks run before the journal records the publication, so a
      // refusal reaches the user with its own message and recovery discards
      // the staged copy as unfinished.
      const publication = {
        tree: snapshot(staged),
        ...copy,
        adopted: item.adopted,
      }

      let previous

      if (item.action === 'update') {
        check()

        const caches = matchingCopy(
          item.destination,
          item.expected!.sha256,
          'installed',
          user,
          () => pinnedFiles(root, item.expected),
        )

        previous = snapshot(item.destination, caches)

        if (inPlace) {
          checkInPlace(item.destination, previous, publication.tree)
          const next = new Set(publication.tree.map(({ path }) => path))

          previous = previous.filter(
            (entry) => !entry.cache || next.has(entry.path),
          )
        }
      }

      writeJournal(journal, {
        ...transaction,
        publication,
        previous,
        inPlace: inPlace || undefined,
      })

      beforePublish?.(staged, item.destination)
      const checkRoute = () => checkSkillRoute(root, scope, item)

      const checkStaged = () => {
        if (!matchesTree(staged, publication.tree))
          throw changedStaging(staging)
      }

      const checkPublication = () => {
        check()

        inspectTransaction(
          { record, transaction, route: item, staging },
          { scope, flags },
        )

        if (stat(backup)) throw changedStaging(staging)

        checkStaged()
        checkRoute()
      }

      if (inPlace) {
        checkPublication()

        moveInPlace(
          { record, transaction, route: item },
          staged,
          checkRoute,
          hooks,
        )

        remember(transaction.previous![0]!.identity)
        completed.push({ record, transaction })
        continue
      }

      if (item.action === 'update') {
        let triedExchange = false
        let exchanged = false

        retryRename(
          () => {
            if (!triedExchange) {
              exchanged = exchange(staged, item.destination)

              if (exchanged) return

              triedExchange = true
            }

            rename(item.destination, backup)
          },
          () => {
            checkPublication()

            return true
          },
          { platform: hooks?.platform },
        )

        if (exchanged) {
          remember(publication.tree[0]!.identity)
          completed.push({ record, transaction })
          continue
        }

        moved = true
      }

      publish(staged, item.destination, () => {
        if (!moved) return checkPublication()

        checkRoute()

        const verified = inspectTransaction(
          { record, transaction, route: item, staging },
          { scope, flags },
        )

        if (verified.backup !== backup) throw changedStaging(staging)

        checkStaged()
      })

      moved = false
      remember(publication.tree[0]!.identity)
      completed.push({ record, transaction })
    } catch (error) {
      failure = { error }
      throw error
    } finally {
      try {
        if (moved) {
          publish(backup, item.destination, () => {
            if (stat(item.destination)) {
              throw new Error(
                `Skill destination ${portablePath(item.destination)} appeared during publication. Inspect the recorded backup at ${portablePath(backup)}.`,
              )
            }

            checkSkillRoute(root, scope, item)

            const verified = inspectTransaction(
              { record, transaction, route: item, staging },
              { scope, flags },
            )

            if (verified.backup !== backup) throw changedStaging(staging)
          })
        }

        if (transaction.identity)
          cleanTransaction(
            root,
            { scope, flags },
            { record, transaction, route: item, staging },
            { afterRemove: hooks?.afterRemove },
          )
        else {
          // This run created the staging folder and removes it only while it
          // is still that folder and empty.
          if (
            created !== undefined &&
            fileIdentity(staging) === created &&
            emptyFolder(staging)
          )
            rmdirSync(staging)

          removeJournal(root, scope, { record, transaction })
        }
      } catch (cleanupError) {
        if (!failure) throw cleanupError

        throw new Error(
          `${errorMessage(failure.error)}\nSkill cleanup failed. ${errorMessage(cleanupError)}`,
          { cause: new AggregateError([failure.error, cleanupError]) },
        )
      }
    }
  }

  return completed
}

function changedStaging(staging: string): Error {
  return new Error(
    `Skill staging at ${portablePath(staging)} changed during publication. Inspect its transaction before retrying.`,
  )
}

function verifiedStaging(
  staged: string,
  sha256: string,
  user: boolean,
): boolean {
  try {
    return digest(collectLocal(staged, 'installed', user)) === sha256
  } catch (error) {
    if (error instanceof UnsupportedSkillResource) return false

    throw error
  }
}
