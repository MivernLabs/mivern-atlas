import { type HostId } from '../hosts/index.ts'
import { type McpServerSelection } from '../manifest/index.ts'
import { type DriverTarget, type HostEntries } from './driver.ts'
import { differingField } from './entry-match.ts'
import { type Install, entryHash, selectionHash } from './installs.ts'

export type Entry = {
  readonly host: HostId
  readonly name: string
  readonly file?: string | undefined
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
    | { readonly kind: 'remove'; readonly install: Install }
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
    })

export type PlanEntry = Observation | Change

export type Config =
  | {
      readonly kind: 'read'
      readonly entries: HostEntries
    }
  | { readonly kind: 'failed'; readonly reason: string }

export function inspectSelected(
  entry: TargetEntry,
  selection: McpServerSelection,
  config: Config,
  {
    install,
    machine,
    explicit,
  }: {
    readonly install: Install | undefined
    readonly machine: string | undefined
    readonly explicit: boolean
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

    if (target.unavailable !== undefined)
      return { ...location, kind: 'unavailable', reason: target.unavailable }

    if (selectionHash(selection) === install.selectionSha256)
      return { ...location, kind: 'current' }

    return inspectWrite(
      { ...entry, kind: 'replace', selection, install, explicit },
      config.entries,
    )
  }

  if (target.unavailable !== undefined)
    return { ...location, kind: 'unavailable', reason: target.unavailable }

  if (machine === undefined)
    return {
      ...location,
      kind: 'failed',
      reason: 'Atlas could not read the machine identity.',
    }

  return inspectWrite(
    { ...entry, kind: 'add', selection, explicit },
    config.entries,
  )
}

export function inspectRetired(
  entry: TargetEntry,
  config: Config,
  install: Install,
  shared: boolean,
): PlanEntry {
  const { host, name, file, target } = entry
  const location = { host, name, file }

  if (config.kind === 'failed') return { ...location, ...config }

  if (!Object.hasOwn(config.entries, name)) return { ...entry, kind: 'forget' }

  if (entryHash(config.entries[name]) !== install.sha256)
    return { ...entry, kind: 'release' }

  if (shared) return { ...location, kind: 'shared' }

  if (target.unavailable !== undefined)
    return { ...location, kind: 'unavailable', reason: target.unavailable }

  return inspectWrite({ ...entry, kind: 'remove', install }, config.entries)
}

function inspectWrite(
  change: Extract<Change, { kind: 'add' | 'replace' | 'remove' }>,
  config: HostEntries,
): PlanEntry {
  const { host, name, file, target } = change
  const reason = target.writeRefusal?.(name, config)

  return reason === undefined
    ? change
    : { host, name, file, kind: 'failed', reason }
}
