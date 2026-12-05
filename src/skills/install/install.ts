import { mkdirSync, rmdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { type CommandScope, type OutputLine } from '../../output/index.ts'
import {
  planStateIgnore,
  type PathValue,
  validateAtlasState,
  atlasDirectory,
  stat,
  takeLock,
  heldLockError,
} from '../../files/index.ts'
import { type Options } from '../load.ts'
import { scopeDirectory } from '../routes.ts'
import { SkillState } from '../state/index.ts'
import { type ReadSkillPaths } from '../protected-paths.ts'
import { recoveryMessage, recoverSkills } from '../recovery/index.ts'
import { obsoleteMessage, removeObsolete } from '../retirement/index.ts'
import { finishTransactions } from '../transactions/index.ts'
import { prepareInstall } from './prepare.ts'
import {
  type BeforeSkillPublish,
  type PublicationHooks,
  applyInstall,
} from './publish.ts'

export async function installSkillLines(
  root: string,
  request: string,
  options: Options & CommandScope,
  beforePublish?: BeforeSkillPublish,
  hooks?: PublicationHooks,
): Promise<OutputLine[]> {
  const scope = scopeDirectory(root, options.scope, options.home)
  const ledger = new SkillState(scope, options.scope)

  if (options.dryRun) {
    const { plan } = await prepareInstall(root, request, options, scope, ledger)

    return previewInstall(plan(), options)
  }

  // Read atlas.json and load the skill under the manifest lock and then the
  // skill lock, the order every writer uses, so an upgrade cannot change a
  // source between this read and the publish.
  return withManifestLock(scope, options.scope === 'user', (warned) =>
    ledger.withWrite(options.flags, warned, async () => {
      const prepared = await prepareInstall(
        root,
        request,
        options,
        scope,
        ledger,
      )

      return publishInstall(
        scope,
        ledger,
        options,
        prepared,
        prepared.plan(),
        beforePublish,
        hooks,
      )
    }),
  )
}

type PreparedInstall = Awaited<ReturnType<typeof prepareInstall>>
type PlannedInstall = ReturnType<PreparedInstall['plan']>

export function previewInstall(
  planned: PlannedInstall,
  options: CommandScope,
): OutputLine[] {
  const { recoveries, install } = planned

  const lines = [
    ...recoveries.map((entry) => recoveryMessage(entry, true, options.flags)),
    ...(install.summary.length > 0 ? install.summary : ['']),
    ...install.obsolete.map((copy) => obsoleteMessage(copy, true)),
  ]

  return lines.map((line) =>
    typeof line !== 'string' && 'tone' in line && line.tone === 'success'
      ? { ...line, tone: 'info' }
      : line,
  )
}

export function publishInstall(
  scope: PathValue,
  ledger: SkillState,
  options: CommandScope,
  { home, name, sha256 }: PreparedInstall,
  planned: PlannedInstall,
  beforePublish?: BeforeSkillPublish,
  hooks?: PublicationHooks,
  batch?: { state: PlannedInstall['state']; recovered: Set<string> },
): OutputLine[] {
  const { savedHosts, recoveries, install, chosen, selection } = planned
  const state = batch?.state ?? planned.state

  const ignore = planStateIgnore(scope.resolved, home !== undefined)
  const { pin, text } = ledger.encode(chosen, sha256, selection)
  ignore?.apply()

  const pending =
    batch === undefined
      ? recoveries
      : recoveries.filter(({ record }) => !batch.recovered.has(record))

  const recovered = recoverSkills(scope, options, pending)

  for (const { record } of pending) batch?.recovered.add(record)
  ledger.cache(pin, text)

  const completed = applyInstall({
    root: scope,
    scope: options.scope,
    flags: options.flags,
    plan: install,
    name,
    skill: chosen,
    sha256,
    beforePublish,
    hooks,
  })

  const obsolete = removeObsolete(scope, options, install)

  const next = {
    selections: {
      ...state.selections,
      [name]: {
        ...selection,
        hosts: savedHosts,
        fixedHosts: savedHosts.length > 0 ? selection.fixedHosts : undefined,
      },
    },
    pins: { ...state.pins, [name]: { ...pin, paths: install.paths } },
    installs: { ...state.installs, [name]: install.paths },
    lockRoutes: state.lockRoutes,
  }

  ledger.write(next)

  if (batch !== undefined) batch.state = next

  finishTransactions(
    scope,
    options.scope,
    completed,
    recoveries.filter((entry) => entry.transaction.name === name),
  )

  return [
    ...recovered,
    ...(install.summary.length > 0 ? install.summary : ['']),
    ...obsolete,
  ]
}

// The same lock Project takes for atlas.json, created with the state folder when needed.
export async function withManifestLock<T>(
  scope: PathValue,
  user: boolean,
  action: (warned: Set<string>) => Promise<T>,
) {
  validateAtlasState(scope.resolved, user)
  const directory = atlasDirectory(scope.resolved)
  const created = !stat(directory)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const lock = join(directory, '.write-lock')
  const label = user ? '~/.atlas/.write-lock' : '.atlas/.write-lock'
  const warned = new Set<string>()

  const held = takeLock(lock, () => heldLockError(label), warned)

  try {
    return await action(warned)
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
  options: CommandScope & {
    home?: string | undefined
    warned: Set<string>
  },
  action: (skillPaths: ReadSkillPaths) => Promise<T>,
): Promise<T> {
  const { scope, flags, home, warned } = options

  return new SkillState(scopeDirectory(root, scope, home), scope).withWrite(
    flags,
    warned,
    action,
  )
}
