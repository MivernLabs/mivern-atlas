import { type HostId } from '../hosts/index.ts'
import { type McpServerSelection } from '../manifest/index.ts'
import { type DriverTarget } from './driver.ts'
import { type Install, entryHash, selectionHash } from './installs.ts'

export type Entry = {
  readonly host: HostId
  readonly name: string
  readonly file?: string | undefined
}

export type Issue = Entry & {
  readonly kind:
    'conflict' | 'edited' | 'unavailable' | 'unsupported' | 'failed'
  readonly reason: string
}

type TargetEntry = Entry & {
  readonly file: string
  readonly target: DriverTarget
}

export type Change = TargetEntry &
  (
    | { readonly kind: 'add'; readonly selection: McpServerSelection }
    | {
        readonly kind: 'replace'
        readonly selection: McpServerSelection
        readonly install: Install
      }
    | { readonly kind: 'remove'; readonly install: Install }
    | { readonly kind: 'forget' }
  )

export type Observation =
  Issue | (Entry & { readonly kind: 'current' | 'shared' })
export type PlanEntry = Observation | Change

export type Config =
  | {
      readonly kind: 'read'
      readonly entries: Readonly<Record<string, unknown>>
    }
  | { readonly kind: 'failed'; readonly reason: string }

export function inspectSelected(
  entry: TargetEntry,
  selection: McpServerSelection,
  config: Config,
  install: Install | undefined,
  shared: boolean,
  machine: string | undefined,
): PlanEntry {
  const issue = inspect(entry, config, install)

  if (issue) return issue

  const present =
    config.kind === 'read' && Object.hasOwn(config.entries, entry.name)

  const { host, name, file, target } = entry

  if (target.unavailable !== undefined)
    return { host, name, file, kind: 'unavailable', reason: target.unavailable }

  if (!present) {
    if (machine === undefined)
      return {
        host,
        name,
        file,
        kind: 'failed',
        reason: 'Atlas could not read the machine identity.',
      }

    return { ...entry, kind: 'add', selection }
  }

  if (
    install === undefined ||
    selectionHash(selection) === install.selectionSha256
  )
    return { host, name, file, kind: 'current' }

  if (shared) {
    return {
      host,
      name,
      file,
      kind: 'failed',
      reason:
        'Another selected host reads this config. Atlas kept the shared entry.',
    }
  }

  return { ...entry, kind: 'replace', selection, install }
}

export function inspectRetired(
  entry: TargetEntry,
  config: Config,
  install: Install,
  shared: boolean,
): PlanEntry {
  const issue = inspect(entry, config, install)

  if (issue) return issue

  if (config.kind === 'read' && !Object.hasOwn(config.entries, entry.name))
    return { ...entry, kind: 'forget' }

  const { host, name, file, target } = entry

  if (shared) return { host, name, file, kind: 'shared' }

  if (target.unavailable !== undefined)
    return { host, name, file, kind: 'unavailable', reason: target.unavailable }

  return { ...entry, kind: 'remove', install }
}

function inspect(
  entry: Entry,
  config: Config,
  install: Install | undefined,
): Issue | undefined {
  if (config.kind === 'failed')
    return {
      host: entry.host,
      name: entry.name,
      file: entry.file,
      kind: 'failed',
      reason: config.reason,
    }

  if (!Object.hasOwn(config.entries, entry.name)) return

  const { host, name, file } = entry

  if (install === undefined)
    return {
      host,
      name,
      file,
      kind: 'conflict',
      reason:
        'An entry already exists without a local Atlas install record. Choose another name or remove the existing entry in the host.',
    }

  if (entryHash(config.entries[name]) !== install.sha256)
    return {
      host,
      name,
      file,
      kind: 'edited',
      reason:
        'The entry changed since Atlas wrote it. Restore it to its installed contents or manage it in the host.',
    }
}
