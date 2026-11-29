import { mkdirSync, rmdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { type OutputLine } from '../../output/index.ts'
import {
  planStateIgnore,
  type PathValue,
  validateAtlasState,
  atlasDirectory,
  stat,
  takeLock,
} from '../../files/index.ts'
import { type Options } from '../load.ts'
import { scopeDirectory } from '../routes.ts'
import { SkillState, type SkillScope } from '../state/index.ts'
import { recoveryMessage, recoverSkills } from '../recovery/index.ts'
import { obsoleteMessage, removeObsolete } from '../retirement/index.ts'
import { finishTransactions } from '../transactions.ts'
import { prepareInstall } from './prepare.ts'
import {
  type BeforeSkillPublish,
  type PublicationHooks,
  applyInstall,
} from './publish.ts'

export async function installSkillLines(
  root: string,
  request: string,
  options: Options,
  beforePublish?: BeforeSkillPublish,
  hooks?: PublicationHooks,
): Promise<OutputLine[]> {
  const scope = scopeDirectory(root, options.scope, options.home)
  const ledger = new SkillState(scope, options.scope)

  if (options.dryRun) {
    const { plan } = await prepareInstall(root, request, options, scope, ledger)
    const { recoveries, install } = plan()

    const lines = [
      ...recoveries.map((entry) => recoveryMessage(entry, true)),
      ...(install.summary.length > 0 ? install.summary : ['']),
      ...install.obsolete.map((copy) => obsoleteMessage(copy, true)),
    ]

    return lines.map((line) =>
      typeof line !== 'string' && 'tone' in line && line.tone === 'success'
        ? { ...line, tone: 'info' }
        : line,
    )
  }

  // Read atlas.json and load the skill under the manifest lock and then the
  // skill lock, the order every writer uses, so an upgrade cannot change a
  // source between this read and the publish.
  return withManifestLock(scope, options.scope === 'user', () =>
    ledger.withWrite(async () => {
      const { plan, home, name, sha256 } = await prepareInstall(
        root,
        request,
        options,
        scope,
        ledger,
      )

      const { state, savedHosts, recoveries, install, chosen, selection } =
        plan()

      const ignore = planStateIgnore(scope.resolved, home !== undefined)
      const { pin, text } = ledger.encode(chosen, sha256, selection)
      ignore?.()
      const recovered = recoverSkills(scope, options.scope, recoveries)
      ledger.cache(pin, text)

      const completed = applyInstall({
        root: scope,
        scope: options.scope,
        plan: install,
        name,
        skill: chosen,
        sha256,
        beforePublish,
        hooks,
      })

      const obsolete = removeObsolete(scope, options.scope, install)

      ledger.write({
        selections: {
          ...state.selections,
          [name]: {
            ...selection,
            hosts: savedHosts,
            fixedHosts:
              savedHosts.length > 0 ? selection.fixedHosts : undefined,
          },
        },
        pins: { ...state.pins, [name]: { ...pin, paths: install.paths } },
        installs: { ...state.installs, [name]: install.paths },
        lockRoutes: state.lockRoutes,
      })

      finishTransactions(
        scope,
        completed,
        recoveries.filter((entry) => entry.transaction.name === name),
      )

      return [
        ...recovered,
        ...(install.summary.length > 0
          ? install.summary.map((line) =>
              typeof line !== 'string' &&
              'tone' in line &&
              line.tone === 'success'
                ? { ...line, tone: 'info' as const }
                : line,
            )
          : ['']),
        ...obsolete,
      ]
    }),
  )
}

// The same lock Project takes for atlas.json, created with the state folder when needed.
export async function withManifestLock<T>(
  scope: PathValue,
  user: boolean,
  action: () => Promise<T>,
) {
  validateAtlasState(scope.resolved, user)
  const directory = atlasDirectory(scope.resolved)
  const created = !stat(directory)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const lock = join(directory, '.write-lock')
  const label = user ? '~/.atlas/.write-lock' : '.atlas/.write-lock'

  const held = takeLock(
    lock,
    () =>
      new Error(
        `Atlas has a write lock. Wait for the active command to finish. If it was interrupted, confirm no Atlas process is writing, remove ${label}, then rerun your command.`,
      ),
  )

  try {
    return await action()
  } finally {
    if (stat(directory)?.isDirectory()) held.release()
    // A refused install leaves no state folder behind when it made one only for its locks.
    if (
      created &&
      stat(directory)?.isDirectory() &&
      readdirSync(directory).length === 0
    )
      rmdirSync(directory)
  }
}

// Hold the skill write lock for a scope, as skill add and sync do.
export function withSkillWriteLock<T>(
  root: string,
  scope: SkillScope,
  home: string | undefined,
  action: () => Promise<T>,
): Promise<T> {
  return new SkillState(scopeDirectory(root, scope, home), scope).withWrite(
    action,
  )
}
