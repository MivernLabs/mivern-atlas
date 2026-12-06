import { errorMessage, isProgrammingError } from '../errors/index.ts'
import { type HostId } from '../hosts/index.ts'
import { type Manifest, type McpServerSelection } from '../manifest/index.ts'
import { type DriverContext, type DriverTarget } from './driver.ts'
import { entryKey, readInstalls } from './installs.ts'
import {
  type Change,
  type Config,
  type Entry,
  type Issue,
  type PlanEntry,
  inspectRetired,
  inspectSelected,
} from './inspection.ts'
import { selectedHosts, targetLookup, unsupportedSelection } from './targets.ts'

export type Plan = {
  readonly entries: readonly PlanEntry[]
  readonly installs: ReturnType<typeof readInstalls>
}

export function planMcp(
  context: DriverContext,
  manifest: Manifest,
  only?: string,
): Plan {
  const selections = Object.entries(manifest.mcp?.servers ?? {})

  const installs = readInstalls(
    context.root,
    context.scope,
    selections.length > 0,
  )

  const hostsFor = selectedHosts(context, manifest)
  const targetFor = targetLookup(context)
  const read = configReader()

  const active: {
    location: Entry
    selection: McpServerSelection
    target: ReturnType<typeof targetFor>
  }[] = []

  for (const [name, selection] of selections) {
    if (only !== undefined && name !== only) continue

    for (const host of hostsFor(selection)) {
      const target = targetFor(host)
      const file = target.kind === 'supported' ? target.file : target.sharedFile

      active.push({
        location: { name, host, ...(file === undefined ? {} : { file }) },
        selection,
        target,
      })
    }
  }

  const readers = new Map<string, Set<HostId>>()

  for (const { location } of active) {
    if (location.file === undefined) continue

    const key = entryKey({ file: location.file, name: location.name })
    const hosts = readers.get(key) ?? new Set<HostId>()
    hosts.add(location.host)
    readers.set(key, hosts)
  }

  const entries: PlanEntry[] = []
  const planned = new Map<string, PlanEntry>()

  for (const { location, target, selection } of active) {
    const reason =
      unsupportedSelection(location.host, context, selection) ??
      (target.kind === 'unsupported' ? target.reason : undefined)

    if (reason !== undefined) {
      entries.push({ ...location, kind: 'unsupported', reason })
      continue
    }

    if (target.kind !== 'supported') continue

    const entry = { ...location, file: target.file, target }
    const key = entryKey(entry)
    const existing = planned.get(key)

    const result =
      existing ??
      inspectSelected(
        entry,
        selection,
        read(target),
        installs.entries.get(key),
        (readers.get(key)?.size ?? 0) > 1,
        installs.machine,
      )

    planned.set(key, result)
    entries.push({ ...result, host: entry.host })
  }

  for (const [key, install] of installs.entries) {
    const { host, file, name } = install

    if (planned.has(key) || (only !== undefined && name !== only)) continue

    const target = targetFor(host)

    if (target.kind !== 'supported' || target.file !== file) {
      entries.push({
        host,
        file,
        name,
        kind: 'failed',
        reason:
          'Set the host to use the recorded config again, then rerun Atlas.',
      })

      continue
    }

    entries.push(
      inspectRetired(
        { host, file, name, target },
        read(target),
        install,
        readers.has(key),
      ),
    )
  }

  return { entries, installs }
}

export function isIssue(entry: PlanEntry): entry is Issue {
  return 'reason' in entry
}

export function isChange(entry: PlanEntry): entry is Change {
  return 'target' in entry
}

function configReader(): (target: DriverTarget) => Config {
  const cache = new Map<string, Config>()

  return (target) => {
    const previous = cache.get(target.file)

    if (previous) return previous

    let result: Config

    try {
      result = { kind: 'read', entries: target.read() }
    } catch (error) {
      if (isProgrammingError(error)) throw error

      result = { kind: 'failed', reason: errorMessage(error) }
    }

    cache.set(target.file, result)

    return result
  }
}
