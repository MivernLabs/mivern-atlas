import { errorMessage, isProgrammingError } from '../errors/index.ts'
import { type Scope } from '../hosts/index.ts'
import { type Install, entryHash, entryKey, selectionHash } from './installs.ts'
import { type Entry, type Observation, type Change } from './inspection.ts'
import {
  entryChangedDuringSync,
  HostCommandError,
  readTargetConfig,
  UntrustedWorkspaceError,
} from './driver.ts'
import { differingField } from './entry-match.ts'
import { type Plan, isChange } from './plan.ts'

type Completed = Entry & {
  readonly kind:
    'installed' | 'updated' | 'removed' | 'forgotten' | 'released' | 'recorded'
}

const warnedResults: ReadonlySet<(Observation | Completed)['kind']> = new Set([
  'installed',
  'updated',
  'recorded',
  'current',
])

type SelectedWrite = Extract<Change, { kind: 'add' | 'replace' | 'record' }>

export function rememberDeferredRemovals(
  plan: Plan,
  signal: AbortSignal,
): void {
  for (const entry of plan.entries) {
    if (entry.kind !== 'skipped' || entry.deferredDefaultRemoval === undefined)
      continue

    rememberDefaultRemoval(plan.installs, entry.deferredDefaultRemoval, signal)
  }
}

function rememberDefaultRemoval(
  installs: Plan['installs'],
  install: Install,
  signal: AbortSignal,
): void {
  const pending = installs.entries.get(entryKey(install))

  if (pending === undefined || pending.defaultHost === true) return

  signal.throwIfAborted()
  installs.save({ ...pending, defaultHost: true }, pending)
}

export async function applyMcp(
  plan: Plan,
  scope: Scope,
  signal: AbortSignal,
): Promise<readonly (Observation | Completed)[]> {
  rememberDeferredRemovals(plan, signal)

  const results: (Observation | Completed)[] = []
  const applied = new Map<string, Observation | Completed>()

  for (const entry of plan.entries) {
    signal.throwIfAborted()

    if (!isChange(entry)) {
      results.push(entry)
      continue
    }

    const key = entryKey(entry)

    const result =
      applied.get(key) ?? (await applyEntry(plan, scope, entry, signal))

    applied.set(key, result)

    // A warning names a setting that takes the place of the entry Atlas
    // manages, so it fits only an entry that is now in place.
    results.push({
      ...result,
      host: entry.host,
      warnings: warnedResults.has(result.kind) ? entry.warnings : undefined,
    })
  }

  return results
}

async function applyEntry(
  { installs }: Plan,
  scope: Scope,
  change: Change,
  signal: AbortSignal,
): Promise<Observation | Completed> {
  const { host, name, file, target, kind } = change
  const entry = { host, name, file }

  try {
    if (kind === 'forget' || kind === 'release') {
      installs.save(undefined, entry)

      return { ...entry, kind: kind === 'forget' ? 'forgotten' : 'released' }
    }

    if (kind === 'record') {
      saveInstall(installs, change, { scope, sha256: change.install.sha256 })

      return { ...entry, kind: 'recorded' }
    }

    if (kind === 'replace' || kind === 'remove') {
      const { entries, text, ambiguous, table } = readTargetConfig(target)
      const ambiguousReason = ambiguous?.(name)

      if (ambiguousReason !== undefined) throw new Error(ambiguousReason)

      if (
        !Object.hasOwn(entries, name) ||
        entryHash(entries[name]) !== change.install.sha256
      )
        throw entryChangedDuringSync()

      const refusal = target.writeRefusal?.(
        name,
        entries,
        kind === 'replace' ? change.selection : undefined,
        text,
        table?.(name),
      )

      if (refusal !== undefined) throw new Error(refusal)

      if (kind === 'replace' && target.replace !== undefined) {
        if (target.replace === 'add') {
          await replaceWithHostAdd(change, { installs, scope, signal })
        } else {
          await target.replace(name, change.selection, {
            signal,
            installedSha256: change.install.sha256,
          })
        }
      } else {
        await target.remove(name, signal, change.install.sha256)

        if (Object.hasOwn(target.read(), name))
          throw new Error('The host did not remove the entry.')

        installs.save(undefined, entry)

        if (kind === 'remove') return { ...entry, kind: 'removed' }
      }
    }

    if (kind === 'add' || target.replace === undefined) {
      const {
        entries: before,
        text,
        ambiguous,
        table,
      } = readTargetConfig(target)

      const ambiguousReason = ambiguous?.(name)

      if (ambiguousReason !== undefined) throw new Error(ambiguousReason)

      if (Object.hasOwn(before, name))
        throw new Error(
          'An entry appeared before Atlas could add it. Rerun Atlas to inspect it.',
        )

      const refusal = target.writeRefusal?.(
        name,
        before,
        undefined,
        text,
        table?.(name),
      )

      if (refusal !== undefined) throw new Error(refusal)

      installs.save(undefined, entry)
      await target.add(name, change.selection, { signal })
    }

    const entries = target.read()

    if (!Object.hasOwn(entries, name)) {
      installs.save(undefined, entry)
      throw new Error(
        'The host did not write the entry to the expected config file.',
      )
    }

    const written = entries[name]
    const field = differingField(target, change.selection, written)
    const sha256 = entryHash(written)

    if (field !== undefined) {
      const installed = installs.entries.get(entryKey(entry))

      if (sha256 === installed?.sha256)
        throw new Error(
          'The host did not update the entry. Rerun Atlas to inspect it.',
        )

      installs.save(undefined, entry)
      throw new Error(
        `The host wrote a different value for "${field}". Atlas left the entry unrecorded. Review it in the host configuration.`,
      )
    }

    saveInstall(installs, change, { scope, sha256 })

    return { ...entry, kind: kind === 'add' ? 'installed' : 'updated' }
  } catch (error) {
    signal.throwIfAborted()

    if (isProgrammingError(error)) throw error

    const reason = errorMessage(error)

    if (
      error instanceof UntrustedWorkspaceError &&
      'explicit' in change &&
      !change.explicit
    ) {
      if (change.kind === 'remove') {
        try {
          rememberDefaultRemoval(installs, change.install, signal)
        } catch (saveError) {
          signal.throwIfAborted()

          if (isProgrammingError(saveError)) throw saveError

          return { ...entry, kind: 'failed', reason: errorMessage(saveError) }
        }
      }

      return { ...entry, kind: 'skipped', reason, shortReason: reason }
    }

    const failure = error instanceof HostCommandError ? 'host-failed' : 'failed'

    return { ...entry, kind: failure, reason }
  }
}

async function replaceWithHostAdd(
  change: Extract<SelectedWrite, { kind: 'replace' }>,
  {
    installs,
    scope,
    signal,
  }: {
    readonly installs: Plan['installs']
    readonly scope: Scope
    readonly signal: AbortSignal
  },
): Promise<void> {
  const { target, name, selection } = change

  try {
    await target.add(name, selection, { signal })
  } catch (error) {
    if (!(error instanceof HostCommandError) && !signal.aborted) throw error

    // The host process has closed. Reading the file also works after abort.
    try {
      const entries = target.read()
      const written = Object.hasOwn(entries, name) ? entries[name] : undefined
      const sha256 = written === undefined ? undefined : entryHash(written)

      if (sha256 !== change.install.sha256) {
        if (
          sha256 !== undefined &&
          differingField(target, selection, written) === undefined
        )
          saveInstall(installs, change, { scope, sha256 })
        else installs.save(undefined, change)
      }
    } catch (recoveryError) {
      if (isProgrammingError(recoveryError)) throw recoveryError
      if (signal.aborted) throw error

      throw new HostCommandError(
        `${errorMessage(error)} Atlas could not reconcile the install record. ${errorMessage(recoveryError)}`,
        { cause: new AggregateError([error, recoveryError]) },
      )
    }

    throw error
  }
}

function saveInstall(
  installs: Plan['installs'],
  { host, name, file, selection, explicit }: SelectedWrite,
  { scope, sha256 }: { readonly scope: Scope; readonly sha256: string },
): void {
  const entry = { host, name, file }

  installs.save(
    {
      ...entry,
      scope,
      sha256,
      selectionSha256: selectionHash(selection),
      ...(!explicit && { defaultHost: true as const }),
    },
    entry,
  )
}

export type McpResult = Observation | Completed | Change
