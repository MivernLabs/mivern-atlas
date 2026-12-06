import { join } from 'node:path'
import { allHosts, detectHosts, type HostId } from '../hosts/index.ts'
import { type Manifest, type McpServerSelection } from '../manifest/index.ts'
import { claudeDriver } from './claude.ts'
import {
  type DriverContext,
  type DriverTarget,
  type FailedTarget,
  type McpDriver,
  type UnsupportedTarget,
} from './driver.ts'

const drivers: readonly McpDriver[] = [claudeDriver]

export function selectedHosts(
  context: DriverContext,
  manifest: Manifest,
): (server: McpServerSelection) => readonly HostId[] {
  let defaults: readonly HostId[] | undefined

  return ({ hosts }) => {
    if (hosts !== undefined) return [...new Set(hosts)]

    defaults ??=
      context.scope === 'project'
        ? allHosts
        : (manifest.hosts ??
          detectHosts(
            context.home,
            process.env.PATH ?? '',
            context.root,
            context.homeOverride,
          ))

    return [...new Set(defaults)]
  }
}

type Target = DriverTarget | UnsupportedTarget | FailedTarget

export function targetLookup(context: DriverContext): (host: HostId) => Target {
  const targets = new Map<HostId, Target>()

  return (host) => {
    const previous = targets.get(host)

    if (previous) return previous

    const driver = drivers.find((candidate) => candidate.host === host)
    const target = driver?.target(context) ?? unsupported(host, context)
    targets.set(host, target)

    return target
  }
}

export function unsupportedSelection(
  host: HostId,
  context: DriverContext,
  server: McpServerSelection,
): { reason: string; shortReason: string } | undefined {
  if (host === 'codex' && (context.scope === 'project' || server.env?.length)) {
    return {
      reason:
        'Codex supports MCP management only in user scope and without environment references. Its MCP CLI stores literal environment values.',
      shortReason: 'Codex needs user scope and no environment references.',
    }
  }
}

function unsupported(
  host: HostId,
  { scope, root }: DriverContext,
): UnsupportedTarget {
  const sharedFile =
    host === 'copilot' && scope === 'project'
      ? join(root, '.mcp.json')
      : undefined

  return {
    kind: 'unsupported',
    reason: `MCP management is unsupported for ${host} in ${scope} scope.`,
    ...(sharedFile === undefined ? {} : { sharedFile }),
  }
}
