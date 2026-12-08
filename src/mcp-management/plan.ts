import { portablePath } from '../files/index.ts'
import { type Manifest, type McpServerSelection } from '../manifest/index.ts'
import { type DriverContext } from './driver.ts'
import { entryKey, readInstalls } from './installs.ts'
import {
  type Change,
  type Entry,
  type Issue,
  type PlanEntry,
  configReader,
  inspectRetired,
  inspectSelected,
  withWarnings,
} from './inspection.ts'
import { selectedHosts, targetLookup } from './targets.ts'
import {
  type ActiveTarget,
  type SharedCandidate,
  analyzeSharedTargets,
  writersFirst,
} from './shared-file.ts'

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

  const active: ActiveTarget[] = []

  for (const [name, selection] of selections) {
    for (const host of hostsFor(selection)) {
      const target = targetFor(host)

      const file =
        target.kind === 'unsupported' ? target.sharedFile : target.file

      active.push({
        location: { name, host, ...(file === undefined ? {} : { file }) },
        selection,
        explicit: selection.hosts !== undefined,
        target,
        limitation:
          target.kind === 'supported'
            ? target.unsupportedSelection?.(name, selection)
            : undefined,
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

  const retired: SharedCandidate[] = []

  for (const [key, { host, file, name }] of installs.entries) {
    if (readers.has(key) || (only !== undefined && name !== only)) continue

    const target = targetFor(host)

    if (target.kind === 'supported' && target.file === file)
      retired.push({ location: { host, file, name }, target })
  }

  // Records retire under the hosts that selected them before this edit, or
  // under the project hosts during sync.
  const retiringHosts =
    context.scope === 'project' &&
    (edit === undefined || edit.previous !== undefined)
      ? hostsFor(edit?.previous)
      : []

  const shared = analyzeSharedTargets({
    context,
    active,
    retired,
    targetFor,
    retiringHosts,
  })

  const entries: PlanEntry[] = []
  const planned = new Map<string, PlanEntry>()
  const failedTargets = new Set<string>()

  for (const candidate of writersFirst(active, shared.writers)) {
    const { location, selection, explicit, target, limitation } = candidate

    if (only !== undefined && location.name !== only) continue

    if (target.kind === 'failed') {
      entries.push({ ...location, kind: 'failed', reason: target.reason })
      failedTargets.add(JSON.stringify([location.host, location.name]))
      continue
    }

    const limited = target.kind === 'unsupported' ? target : limitation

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

    const entry = {
      ...location,
      file: target.file,
      target: shared.effectiveTarget(location.host, target),
    }

    const sharedKey = entryKey(entry)

    const conflict =
      shared.conflictForFile(entry.file) ?? shared.entryConflicts.get(sharedKey)

    if (conflict !== undefined) {
      entries.push({ ...location, kind: 'failed', reason: conflict })
      continue
    }

    const existing = planned.get(sharedKey)

    const config = read(entry.target, entry.name)

    const result =
      existing ??
      inspectSelected(entry, selection, config, {
        install: installs.entries.get(sharedKey),
        machine: installs.machine,
        explicit,
        intent: edit === undefined ? 'sync' : 'add',
        selectedHosts: shared.hosts.get(sharedKey),
      })

    planned.set(sharedKey, result)
    entries.push(withWarnings({ ...result, host: entry.host }, config))
  }

  for (const [key, install] of installs.entries) {
    const { host, file, name } = install

    const hosts = readers.get(key)

    // A rejected selection does not retire that host's existing entry.
    if (
      planned.has(key) ||
      shared.entryConflicts.has(key) ||
      hosts?.has(host) ||
      (only !== undefined && name !== only)
    )
      continue

    const conflict = shared.conflictForFile(file)

    if (conflict !== undefined) {
      entries.push({ host, file, name, kind: 'failed', reason: conflict })
      continue
    }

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

    const writer = shared.effectiveTarget(host, target)

    entries.push(
      inspectRetired({ host, file, name, target: writer }, read(writer, name), {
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
