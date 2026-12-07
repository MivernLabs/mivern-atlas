import { errorMessage, isProgrammingError } from '../errors/index.ts'
import { portablePath } from '../files/index.ts'
import { type Manifest, type McpServerSelection } from '../manifest/index.ts'
import { type DriverContext, type DriverTarget } from './driver.ts'
import { entryHash, entryKey, readInstalls } from './installs.ts'
import {
  type Change,
  type Config,
  type Entry,
  type Issue,
  type PlanEntry,
  inspectRetired,
  inspectSelected,
} from './inspection.ts'
import { selectedHosts, targetLookup } from './targets.ts'

export type Plan = {
  readonly entries: readonly PlanEntry[]
  readonly installs: ReturnType<typeof readInstalls>
}

export function planMcp(
  context: DriverContext,
  manifest: Manifest,
  edit?: {
    readonly name: string
    readonly previous: McpServerSelection | undefined
  },
): Plan {
  const selections = new Map(Object.entries(manifest.mcp?.servers ?? {}))
  const only = edit?.name

  const installs = readInstalls(
    context.root,
    context.scope,
    selections.size > 0,
  )

  const hostsFor = selectedHosts(context, manifest)
  const targetFor = targetLookup(context)
  const read = configReader()

  const active: {
    location: Entry
    selection: McpServerSelection
    explicit: boolean
    target: ReturnType<typeof targetFor>
  }[] = []

  for (const [name, selection] of selections) {
    if (only !== undefined && name !== only) continue

    for (const host of hostsFor(selection)) {
      const target = targetFor(host)

      const file =
        target.kind === 'unsupported' ? target.sharedFile : target.file

      active.push({
        location: { name, host, ...(file === undefined ? {} : { file }) },
        selection,
        explicit: selection.hosts !== undefined,
        target,
      })
    }
  }

  const readers = new Map<string, Set<Entry['host']>>()

  for (const {
    location: { file, name, host },
  } of active) {
    if (file === undefined) continue

    const key = entryKey({ file, name })
    const hosts = readers.get(key) ?? new Set<Entry['host']>()
    hosts.add(host)
    readers.set(key, hosts)
  }

  const sharedConflicts = findSharedFormatConflicts(active)
  const entries: PlanEntry[] = []
  const planned = new Map<string, PlanEntry>()
  const failedTargets = new Set<string>()

  for (const { location, target, selection, explicit } of active) {
    if (target.kind === 'failed') {
      entries.push({ ...location, kind: 'failed', reason: target.reason })
      failedTargets.add(JSON.stringify([location.host, location.name]))
      continue
    }

    const limited =
      target.kind === 'unsupported'
        ? target
        : target.unsupportedSelection?.(location.name, selection)

    if (limited !== undefined) {
      const { reason, shortReason } = limited

      entries.push(
        explicit
          ? { ...location, kind: 'unsupported', reason }
          : {
              ...location,
              kind: 'skipped',
              reason,
              ...(shortReason === undefined ? {} : { shortReason }),
            },
      )

      continue
    }

    if (target.kind !== 'supported') continue

    const entry = { ...location, file: target.file, target }
    const key = entryKey(entry)
    const conflict = sharedConflicts.get(key)

    if (conflict !== undefined) {
      entries.push({
        ...location,
        file: target.file,
        kind: 'failed',
        reason: conflict,
      })

      continue
    }

    const existing = planned.get(key)

    const result =
      existing ??
      inspectSelected(entry, selection, read(target), {
        install: installs.entries.get(key),
        machine: installs.machine,
        explicit,
        intent: edit === undefined ? 'sync' : 'add',
      })

    planned.set(key, result)
    entries.push({ ...result, host: entry.host })
  }

  for (const [key, install] of installs.entries) {
    const { host, file, name } = install

    const hosts = readers.get(key)

    // A rejected selection does not retire that host's existing entry.
    if (
      planned.has(key) ||
      sharedConflicts.has(key) ||
      hosts?.has(host) ||
      (only !== undefined && name !== only)
    )
      continue

    const target = targetFor(host)

    if (target.kind === 'failed') {
      if (!failedTargets.has(JSON.stringify([host, name])))
        entries.push({
          host,
          name,
          file: target.file,
          kind: 'failed',
          reason: target.reason,
        })

      continue
    }

    if (target.kind !== 'supported' || target.file !== file) {
      entries.push({
        host,
        file,
        name,
        kind: 'failed',
        reason: `The install record for "${name}" points to the old config ${portablePath(file)}. Delete that record from ${portablePath(installs.file)}, then rerun Atlas.`,
      })

      continue
    }

    const selection = edit?.previous ?? selections.get(name)

    const explicit =
      selection !== undefined && selection.hosts === undefined
        ? false
        : selection?.hosts?.includes(host) || install.defaultHost !== true

    entries.push(
      inspectRetired({ host, file, name, target }, read(target), {
        install,
        shared: hosts !== undefined,
        explicit,
      }),
    )
  }

  return { entries, installs }
}

export function isIssue(
  entry: Entry & { readonly kind: string },
): entry is Issue {
  return 'reason' in entry && entry.kind !== 'skipped'
}

export function isChange(entry: PlanEntry): entry is Change {
  return 'target' in entry
}

function findSharedFormatConflicts(
  active: readonly {
    readonly location: Entry
    readonly selection: McpServerSelection
    readonly target: ReturnType<ReturnType<typeof targetLookup>>
  }[],
): ReadonlyMap<string, string> {
  const groups = new Map<
    string,
    {
      readonly name: string
      readonly hosts: Set<Entry['host']>
      readonly formats: Set<string>
    }
  >()

  for (const { location, selection, target } of active) {
    if (target.kind !== 'supported') continue
    if (target.unsupportedSelection?.(location.name, selection) !== undefined)
      continue

    const key = entryKey({ file: target.file, name: location.name })

    const group = groups.get(key) ?? {
      name: location.name,
      hosts: new Set(),
      formats: new Set(),
    }

    group.hosts.add(location.host)
    group.formats.add(entryHash(target.expectedEntry(selection)))
    groups.set(key, group)
  }

  const conflicts = new Map<string, string>()

  for (const [key, { name, hosts, formats }] of groups) {
    if (formats.size <= 1) continue

    const list = [...hosts].sort().join(', ')

    conflicts.set(
      key,
      `These hosts share one config file but expect different entry formats for "${name}": ${list}. Give each host its own config directory.`,
    )
  }

  return conflicts
}

function configReader(): (target: DriverTarget) => Config {
  const cache = new Map<string, Config>()

  return (target) => {
    const previous = cache.get(target.file)

    if (previous) return previous

    let result: Config

    try {
      const entries = target.read()

      result = {
        kind: 'read',
        entries,
        ...(target.ambiguousEntry !== undefined && {
          ambiguous: target.ambiguousEntry,
        }),
      }
    } catch (error) {
      if (isProgrammingError(error)) throw error

      result = { kind: 'failed', reason: errorMessage(error) }
    }

    cache.set(target.file, result)

    return result
  }
}
