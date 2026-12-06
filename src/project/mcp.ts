import { type HostId, userHome } from '../hosts/index.ts'
import {
  type Manifest,
  type McpServerSelection,
  manifestSchema,
  mcpManifestSchema,
} from '../manifest/index.ts'
import {
  displayPath,
  pathValue,
  planStateIgnore,
  readStateText,
  replaceFile,
  serializedText,
  stat,
  type FileChange,
} from '../files/index.ts'
import { mark, toned, type OutputLine } from '../output/index.ts'
import {
  type DriverContext,
  type McpResult,
  type PlanEntry,
  applyMcp,
  isIssue,
  mcpFileChanges,
  mcpResultLine,
  mcpResultMessage,
  planMcp,
  selectedHosts,
} from '../mcp-management/index.ts'
import { type ProjectContext, destination } from './context.ts'
import {
  manifestForWrite,
  manifestLocation,
  readManifest,
} from './manifest-file.ts'
import { requireAtlasState, withUpgradeLock } from './write-lock.ts'

function driverContext(context: ProjectContext): DriverContext {
  const root = pathValue(context.root).resolved

  return {
    root,
    scope: context.scope,
    home: context.scope === 'user' ? root : userHome(context.homeOverride),
    homeOverride: context.homeOverride,
  }
}

type McpRow = {
  readonly name: string
  readonly command: string
  readonly args: readonly string[]
  readonly env: readonly string[]
  readonly hosts: readonly HostId[]
}

export function listMcp(context: ProjectContext): McpRow[] {
  if (context.scope === 'user' && !stat(context.manifest)) return []

  requireAtlasState(context)
  const manifest = readManifest(context, manifestLocation(context))
  const hostsFor = selectedHosts(driverContext(context), manifest)

  return Object.entries(manifest.mcp?.servers ?? {}).map(([name, server]) => ({
    name,
    command: server.command,
    args: server.args ?? [],
    env: server.env ?? [],
    hosts: hostsFor(server),
  }))
}

type Edit =
  | { readonly kind: 'add'; readonly selection: McpServerSelection }
  | { readonly kind: 'remove' }

export async function editMcp(
  context: ProjectContext,
  name: string,
  edit: Edit,
  dryRun: boolean,
  signal: AbortSignal,
): Promise<McpReport> {
  const operation = async () => {
    const location = manifestLocation(context)

    if (context.scope === 'project' && location.path !== context.manifest)
      throw new Error(
        'Move .atlas/atlas.json to the project root to select MCP servers.',
      )

    const manifest = manifestForWrite(context, location)
    const { mcp, ...previous } = manifest

    const servers =
      edit.kind === 'add'
        ? { ...mcp?.servers, [name]: edit.selection }
        : { ...mcp?.servers }

    if (edit.kind === 'remove') {
      if (!Object.hasOwn(servers, name))
        throw new Error(
          `No MCP server "${name}" is selected in ${location.label}.`,
        )

      delete servers[name]
    }

    const hasServers = Object.keys(servers).length > 0

    const next: Manifest = {
      ...previous,
      schema: hasServers ? mcpManifestSchema : manifestSchema,
      ...(hasServers && { mcp: { servers } }),
    }

    const { entries, apply } = prepareMcp(context, next, name)

    // A refusal for every target leaves the selection and config files alone.
    if (entries.length > 0 && entries.every(isIssue))
      return reportMcp(context, entries)

    const existing = Object.hasOwn(mcp?.servers ?? {}, name)
      ? mcp?.servers[name]
      : undefined

    const changed =
      edit.kind === 'remove' ||
      JSON.stringify(existing) !== JSON.stringify(edit.selection)

    const lines: OutputLine[] = []

    if (changed) {
      lines.push(
        toned(dryRun ? 'info' : 'success', [
          dryRun
            ? edit.kind === 'add'
              ? 'Would select '
              : 'Would deselect '
            : edit.kind === 'add'
              ? 'Selected '
              : 'Deselected ',
          name,
          ' in ',
          mark('path', location.label),
          '.',
        ]),
      )

      if (!dryRun) {
        signal.throwIfAborted()
        const path = destination(context, location.path)
        const before = readStateText(path)

        const after = serializedText(
          JSON.stringify(next, null, 2) + '\n',
          before,
        )

        replaceFile(path, after)
      }
    }

    if (dryRun) return reportMcp(context, entries, lines)

    planStateIgnore(context.root, context.scope === 'user')?.apply()

    return reportMcp(context, await apply(signal), lines)
  }

  if (dryRun) {
    requireAtlasState(context)

    return operation()
  }

  return withUpgradeLock(context, operation)
}

type PreparedMcp = {
  readonly entries: readonly PlanEntry[]
  changes(): FileChange[]
  apply(signal: AbortSignal): Promise<readonly McpResult[]>
}

export function prepareMcp(
  context: ProjectContext,
  manifest: Manifest,
  name?: string,
): PreparedMcp {
  const plan = planMcp(driverContext(context), manifest, name)

  return {
    entries: plan.entries,
    changes: (): FileChange[] =>
      mcpFileChanges(plan.entries, plan.installs.file),
    apply: (signal: AbortSignal): Promise<readonly McpResult[]> =>
      applyMcp(plan, context.scope, signal),
  }
}

export type McpSummary = {
  readonly name: string
  readonly host: HostId
  readonly file?: string
  readonly status: McpResult['kind']
  readonly message: string
}

export type McpReport = {
  readonly lines: readonly OutputLine[]
  readonly failure?: readonly OutputLine[]
  readonly summary: readonly McpSummary[]
}

export function reportMcp(
  context: ProjectContext,
  results: readonly McpResult[],
  lines: OutputLine[] = [],
): McpReport {
  const failure: OutputLine[] = []
  const summary: McpSummary[] = []
  const prefix = context.scope === 'user' ? '~/' : ''
  let root: ReturnType<typeof pathValue> | undefined

  for (const result of results) {
    const file =
      result.file === undefined
        ? undefined
        : displayPath((root ??= pathValue(context.root)), result.file, prefix)

    const line = mcpResultLine(result, file)

    if ('reason' in result) failure.push(line)
    else lines.push(line)

    summary.push({
      name: result.name,
      host: result.host,
      ...(file === undefined ? {} : { file }),
      status: result.kind,
      message: mcpResultMessage(result),
    })
  }

  return { lines, summary, ...(failure.length > 0 && { failure }) }
}
