import { isProgrammingError } from '../errors/index.ts'
import { type HostId } from '../hosts/index.ts'
import { type Manifest } from '../manifest/index.ts'
import { displayPath, pathValue, stat } from '../files/index.ts'
import {
  type PlanEntry,
  planMcp,
  selectedHosts,
} from '../mcp-management/index.ts'
import { type ProjectContext } from './context.ts'
import { readManifest, manifestLocation } from './manifest-file.ts'
import { driverContext } from './mcp.ts'
import { requireAtlasState } from './write-lock.ts'

type McpRow = {
  readonly name: string
  readonly command: string
  readonly args: readonly string[]
  readonly env: readonly string[]
  readonly hosts: readonly HostId[]
  // Present only when a host setting takes the place of a managed entry.
  readonly warnings?: readonly ListedWarning[]
}

type ListedWarning = {
  readonly host: HostId
  readonly file: string
  readonly message: string
}

export function listMcp(context: ProjectContext): McpRow[] {
  if (context.scope === 'user' && !stat(context.manifest)) return []

  requireAtlasState(context)
  const manifest = readManifest(context, manifestLocation(context))
  const hostsFor = selectedHosts(driverContext(context), manifest)
  const warnings = mcpWarnings(context, manifest)

  return Object.entries(manifest.mcp?.servers ?? {}).map(([name, server]) => {
    const own = warnings
      .filter((warning) => warning.name === name)
      .map(({ host, file, message }) => ({ host, file, message }))

    return {
      name,
      command: server.command,
      args: server.args ?? [],
      env: server.env ?? [],
      hosts: hostsFor(server),
      ...(own.length > 0 && { warnings: own }),
    }
  })
}

// Listing reports overrides from the host configs it can read. Sync and
// doctor report a config or install record Atlas cannot read, so listing
// skips the warnings then instead of failing.
function mcpWarnings(
  context: ProjectContext,
  manifest: Manifest,
): (ListedWarning & { readonly name: string })[] {
  let entries: readonly PlanEntry[]

  try {
    entries = planMcp(driverContext(context), manifest).entries
  } catch (error) {
    if (isProgrammingError(error)) throw error

    return []
  }

  const root = pathValue(context.root)
  const prefix = context.scope === 'user' ? '~/' : ''

  return entries.flatMap(({ name, host, warnings = [] }) =>
    warnings.map((warning) => {
      const file =
        warning.asGiven === true
          ? warning.file
          : displayPath(root, warning.file, prefix)

      return { name, host, file, message: warning.message(file) }
    }),
  )
}
