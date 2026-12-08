import { errorMessage, isProgrammingError } from '../errors/index.ts'
import { type HostId } from '../hosts/index.ts'
import { type McpServerSelection } from '../manifest/index.ts'
import {
  readTargetConfig,
  type DriverTarget,
  type HostConfigSnapshot,
  type McpWarning,
} from './driver.ts'
import { differingField } from './entry-match.ts'
import { type Install, entryHash, selectionHash } from './installs.ts'

export type Entry = {
  readonly host: HostId
  readonly name: string
  readonly file?: string | undefined
  readonly warnings?: readonly McpWarning[] | undefined
}

export type Issue = Entry & {
  readonly kind:
    | 'conflict'
    | 'edited'
    | 'unavailable'
    | 'unsupported'
    | 'failed'
    | 'host-failed'
  readonly reason: string
}

type TargetEntry = Entry & {
  readonly file: string
  readonly target: DriverTarget
}

export type Change = TargetEntry &
  (
    | {
        readonly kind: 'add'
        readonly selection: McpServerSelection
        readonly explicit: boolean
      }
    | {
        readonly kind: 'replace'
        readonly selection: McpServerSelection
        readonly explicit: boolean
        readonly install: Install
      }
    | {
        readonly kind: 'remove'
        readonly install: Install
        readonly explicit: boolean
      }
    | {
        readonly kind: 'record'
        readonly selection: McpServerSelection
        readonly explicit: boolean
        readonly install: Install
      }
    | { readonly kind: 'forget' }
    | { readonly kind: 'release' }
  )

export type Observation =
  | Issue
  | (Entry & { readonly kind: 'current' | 'shared' | 'unowned' })
  | (Entry & {
      readonly kind: 'skipped'
      readonly reason: string
      readonly shortReason?: string
      readonly deferredDefaultRemoval?: Install
    })

export type PlanEntry = Observation | Change

export type Config =
  | ({ readonly kind: 'read' } & HostConfigSnapshot)
  | { readonly kind: 'failed'; readonly reason: string }

export function configReader(): (
  target: DriverTarget,
  name?: string,
) => Config {
  const cache = new Map<
    string,
    { readonly config: Config; readonly snapshot: boolean }
  >()

  return (target, name) => {
    try {
      const previous = cache.get(target.file)

      const cached =
        previous &&
        (previous.config.kind === 'failed' ||
          previous.snapshot ||
          target.readSnapshot === undefined ||
          Object.keys(previous.config.entries).length === 0)
          ? previous.config
          : undefined

      const config: Config = cached ?? {
        kind: 'read',
        ...readTargetConfig(target),
      }

      if (cached === undefined)
        cache.set(target.file, {
          config,
          snapshot: target.readSnapshot !== undefined,
        })
      if (config.kind === 'failed' || name === undefined) return config

      const reason = config.ambiguous?.(name)

      return reason === undefined ? config : { kind: 'failed', reason }
    } catch (error) {
      if (isProgrammingError(error)) throw error

      return { kind: 'failed', reason: errorMessage(error) }
    }
  }
}

// Only entries Atlas installs, replaces, records or keeps carry warnings,
// because the warning text speaks of the entry Atlas manages.
const warnedKinds: ReadonlySet<PlanEntry['kind']> = new Set([
  'add',
  'replace',
  'record',
  'current',
])

export function withWarnings<T extends PlanEntry>(entry: T, config: Config): T {
  if (config.kind !== 'read' || !warnedKinds.has(entry.kind)) return entry

  const warnings = config.warnings?.(entry.name) ?? []

  return warnings.length === 0 ? entry : { ...entry, warnings }
}

export function inspectSelected(
  entry: TargetEntry,
  selection: McpServerSelection,
  config: Config,
  {
    install,
    machine,
    explicit,
    intent,
    selectedHosts,
  }: {
    readonly install: Install | undefined
    readonly machine: string | undefined
    readonly explicit: boolean
    readonly intent: 'add' | 'sync'
    readonly selectedHosts?: ReadonlySet<HostId> | undefined
  },
): PlanEntry {
  const { host, name, file, target } = entry
  const location = { host, name, file }

  if (config.kind === 'failed') return { ...location, ...config }

  if (Object.hasOwn(config.entries, name)) {
    const actual = entryHash(config.entries[name])

    if (install === undefined) {
      if (differingField(target, selection, config.entries[name]) === undefined)
        return { ...location, kind: 'unowned' }

      return {
        ...location,
        kind: 'conflict',
        reason:
          'An entry already exists without a local Atlas install record. Choose another name or remove the existing entry in the host.',
      }
    }

    if (actual !== install.sha256)
      return {
        ...location,
        kind: 'edited',
        reason:
          'The entry changed since Atlas wrote it. Restore its installed contents to update it, or remove the selection to keep your edits.',
      }

    if (explicit && target.unavailable !== undefined)
      return { ...location, kind: 'unavailable', reason: target.unavailable }

    if (
      selectionHash(selection) === install.selectionSha256 &&
      differingField(target, selection, config.entries[name]) === undefined
    ) {
      if (selectedHosts !== undefined && !selectedHosts.has(install.host))
        return { ...entry, kind: 'record', selection, install, explicit }

      return { ...location, kind: 'current' }
    }

    return inspectWrite(
      { ...entry, kind: 'replace', selection, install, explicit },
      config,
      intent,
    )
  }

  if (machine === undefined)
    return {
      ...location,
      kind: 'failed',
      reason: 'Atlas could not read the machine identity.',
    }

  return inspectWrite(
    { ...entry, kind: 'add', selection, explicit },
    config,
    intent,
  )
}

export function inspectRetired(
  entry: TargetEntry,
  config: Config,
  {
    install,
    shared,
    explicit,
  }: {
    readonly install: Install
    readonly shared: boolean
    readonly explicit: boolean
  },
): PlanEntry {
  const { host, name, file } = entry
  const location = { host, name, file }

  if (config.kind === 'failed') return { ...location, ...config }

  if (!Object.hasOwn(config.entries, name)) return { ...entry, kind: 'forget' }

  if (entryHash(config.entries[name]) !== install.sha256)
    return { ...entry, kind: 'release' }

  if (shared) return { ...location, kind: 'shared' }

  return inspectWrite(
    { ...entry, kind: 'remove', install, explicit },
    config,
    'remove',
  )
}

type WriteChange = Extract<Change, { kind: 'add' | 'replace' | 'remove' }>

function inspectWrite(
  change: WriteChange,
  config: Extract<Config, { kind: 'read' }>,
  intent: 'add' | 'sync' | 'remove',
): PlanEntry {
  const { host, name, file, target, explicit } = change
  const location = { host, name, file }

  if (target.unavailable !== undefined) {
    const reason = target.unavailable

    return explicit
      ? { ...location, kind: 'unavailable', reason }
      : skipDefaultWrite(change, reason)
  }

  const trust = target.workspaceTrust?.(intent)

  if (trust !== undefined && (trust.kind === 'untrusted' || !explicit)) {
    const { reason } = trust

    return explicit
      ? { ...location, kind: 'failed', reason }
      : skipDefaultWrite(change, reason)
  }

  const reason = target.writeRefusal?.(
    name,
    config.entries,
    change.kind === 'remove' ? undefined : change.selection,
    config.text,
    config.table?.(name),
  )

  return reason === undefined ? change : { ...location, kind: 'failed', reason }
}

function skipDefaultWrite(change: WriteChange, reason: string): Observation {
  const { host, name, file } = change

  return {
    host,
    name,
    file,
    kind: 'skipped',
    reason,
    shortReason: reason,
    ...(change.kind === 'remove' &&
      change.install.defaultHost !== true && {
        deferredDefaultRemoval: change.install,
      }),
  }
}
