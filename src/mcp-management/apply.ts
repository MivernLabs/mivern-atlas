import { errorMessage, isProgrammingError } from '../errors/index.ts'
import { type Scope } from '../hosts/index.ts'
import { type Install, entryHash, entryKey, selectionHash } from './installs.ts'
import { type Entry, type Observation, type Change } from './inspection.ts'
import {
  entryChangedDuringSync,
  HostCommandError,
  UntrustedWorkspaceError,
} from './driver.ts'
import { differingField } from './entry-match.ts'
import { type Plan, isChange } from './plan.ts'

type Completed = Entry & {
  readonly kind: 'installed' | 'updated' | 'removed' | 'forgotten' | 'released'
}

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
    results.push({ ...result, host: entry.host })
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

    if (kind === 'replace' || kind === 'remove') {
      const entries = target.read()

      if (
        !Object.hasOwn(entries, name) ||
        entryHash(entries[name]) !== change.install.sha256
      )
        throw entryChangedDuringSync()

      const refusal = target.writeRefusal?.(name, entries)

      if (refusal !== undefined) throw new Error(refusal)

      if (kind === 'replace' && target.replace !== undefined) {
        await target.replace(name, change.selection, {
          signal,
          installedSha256: change.install.sha256,
        })
      } else {
        await target.remove(name, signal)

        if (Object.hasOwn(target.read(), name))
          throw new Error('The host did not remove the entry.')

        installs.save(undefined, entry)

        if (kind === 'remove') return { ...entry, kind: 'removed' }
      }
    }

    if (kind === 'add' || target.replace === undefined) {
      const before = target.read()

      if (Object.hasOwn(before, name))
        throw new Error(
          'An entry appeared before Atlas could add it. Rerun Atlas to inspect it.',
        )

      const refusal = target.writeRefusal?.(name, before)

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

    installs.save(
      {
        ...entry,
        scope,
        sha256,
        selectionSha256: selectionHash(change.selection),
        ...(!change.explicit && { defaultHost: true as const }),
      },
      entry,
    )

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

export type McpResult = Observation | Completed | Change
