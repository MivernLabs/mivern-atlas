import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { displayPath, pathValue, tryPhysicalPath } from '../files/index.ts'
import { type HostId } from '../hosts/index.ts'
import { type McpServerSelection } from '../manifest/index.ts'
import {
  type DriverContext,
  type DriverTarget,
  type UnsupportedSelection,
} from './driver.ts'
import { type Entry } from './inspection.ts'
import { entryHash, entryKey } from './installs.ts'
import { type targetLookup } from './targets.ts'

export type SharedCandidate = {
  readonly location: Entry
  readonly target: ReturnType<ReturnType<typeof targetLookup>>
}

export type ActiveTarget = SharedCandidate & {
  readonly selection: McpServerSelection
  readonly explicit: boolean
  readonly limitation: UnsupportedSelection | undefined
}

type EntryGroup = {
  readonly name: string
  readonly hosts: Set<HostId>
  readonly formats: Set<string>
}

const sharedProject = {
  scope: 'project',
  file: '.mcp.json',
  cliHost: 'claude',
  fileHost: 'muse',
} as const

export function analyzeSharedTargets({
  context,
  active,
  retired,
  targetFor,
  retiringHosts,
}: {
  readonly context: DriverContext
  readonly active: readonly ActiveTarget[]
  readonly retired: readonly SharedCandidate[]
  readonly targetFor: ReturnType<typeof targetLookup>
  readonly retiringHosts: readonly HostId[]
}) {
  const files = new Map<string, Map<HostId, DriverTarget>>()
  const paths = new Map<string, string>()
  const eligible = active.filter(({ limitation }) => limitation === undefined)

  for (const { location, target } of [...eligible, ...retired]) {
    if (target.kind !== 'supported') continue

    const file =
      paths.get(target.file) ??
      (context.scope === 'user' ? tryPhysicalPath(target.file) : undefined) ??
      target.file

    paths.set(target.file, file)

    const hosts = files.get(file) ?? new Map<HostId, DriverTarget>()
    hosts.set(location.host, target)
    files.set(file, hosts)
  }

  const projectFile = join(context.root, sharedProject.file)
  const projectHosts = files.get(projectFile)

  if (
    context.scope === sharedProject.scope &&
    projectHosts !== undefined &&
    retired.some(({ location }) => location.file === projectFile) &&
    retiringHosts.includes(sharedProject.cliHost) &&
    retiringHosts.includes(sharedProject.fileHost)
  ) {
    // Retiring a record still uses the declared writer for the project's shared file.
    for (const host of [sharedProject.cliHost, sharedProject.fileHost]) {
      const target = targetFor(host)

      if (target.kind === 'supported' && target.file === projectFile)
        projectHosts.set(host, target)
    }
  }

  const projectWriter =
    context.scope === sharedProject.scope
      ? sharedProjectWriter(projectHosts)
      : undefined

  const fileConflicts = new Map<string, string>()

  for (const [file, hosts] of files) {
    const methods = [...hosts].map(([host, target]) =>
      file === projectFile && host === sharedProject.cliHost && projectWriter
        ? projectWriter.target.writer
        : target.writer,
    )

    if (methods.every((writer) => isDeepStrictEqual(writer, methods[0])))
      continue

    const list = [...hosts.keys()].sort().join(', ')

    const label = displayPath(
      pathValue(context.root),
      file,
      context.scope === 'user' ? '~/' : '',
    )

    fileConflicts.set(
      file,
      `These hosts share one config file at ${label} but use different MCP writers: ${list}. Give each host its own config directory.`,
    )
  }

  const groups = new Map<string, EntryGroup>()
  const writers = new Map<string, ActiveTarget>()

  for (const candidate of eligible) {
    const { location, selection, target } = candidate

    if (
      target.kind !== 'supported' ||
      conflictForFile(target.file) !== undefined
    )
      continue

    const key = entryKey({ file: target.file, name: location.name })

    const group = groups.get(key) ?? {
      name: location.name,
      hosts: new Set<HostId>(),
      formats: new Set<string>(),
    }

    group.hosts.add(location.host)
    group.formats.add(entryHash(target.expectedEntry(selection)))
    groups.set(key, group)

    if (
      projectWriter !== undefined &&
      target.file === projectFile &&
      location.host === projectWriter.owner
    )
      writers.set(key, candidate)
  }

  const entryConflicts = new Map<string, string>()
  const hosts = new Map<string, ReadonlySet<HostId>>()

  for (const [key, group] of groups) {
    if (group.formats.size === 1) {
      hosts.set(key, group.hosts)
      continue
    }

    const list = [...group.hosts].sort().join(', ')

    entryConflicts.set(
      key,
      `These hosts share one config file but expect different entry formats for "${group.name}": ${list}. Give each host its own config directory.`,
    )
  }

  return {
    conflictForFile,
    entryConflicts,
    hosts,
    writers,
    effectiveTarget(host: HostId, target: DriverTarget): DriverTarget {
      if (
        projectWriter !== undefined &&
        host === sharedProject.cliHost &&
        target.file === projectFile
      )
        return projectWriter.target

      return target
    },
  }

  function conflictForFile(file: string): string | undefined {
    return fileConflicts.get(paths.get(file) ?? file)
  }
}

function sharedProjectWriter(
  hosts: ReadonlyMap<HostId, DriverTarget> | undefined,
): { readonly target: DriverTarget; readonly owner: HostId } | undefined {
  const claude = hosts?.get(sharedProject.cliHost)
  const muse = hosts?.get(sharedProject.fileHost)

  if (
    claude?.writer.method === sharedProject.cliHost &&
    muse?.writer.method === 'atlas' &&
    claude.writer.format === muse.writer.format &&
    isDeepStrictEqual(claude.writer.tables, muse.writer.tables)
  ) {
    // Keep the host that would have owned the shared entry before the writer changed.
    const owner =
      claude.unavailable === undefined
        ? sharedProject.cliHost
        : sharedProject.fileHost

    return { target: muse, owner }
  }
}

export function* writersFirst(
  active: readonly ActiveTarget[],
  writers: ReadonlyMap<string, ActiveTarget>,
): Iterable<ActiveTarget> {
  const yielded = new Set<ActiveTarget>()

  for (const candidate of active) {
    if (yielded.has(candidate)) continue

    const { location } = candidate

    if (location.file !== undefined) {
      const writer = writers.get(
        entryKey({ file: location.file, name: location.name }),
      )

      if (
        writer !== undefined &&
        writer !== candidate &&
        !yielded.has(writer)
      ) {
        yielded.add(writer)
        yield writer
      }
    }

    yielded.add(candidate)
    yield candidate
  }
}
