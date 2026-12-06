import { allHosts, detectHosts, type HostId } from '../hosts/index.ts'
import { type Manifest, type McpServerSelection } from '../manifest/index.ts'
import { claudeDriver } from './claude.ts'
import { codexDriver } from './codex.ts'
import { copilotDriver } from './copilot.ts'
import { geminiDriver } from './gemini.ts'
import {
  type DriverContext,
  type DriverTarget,
  type FailedTarget,
  type McpDriver,
  type UnsupportedTarget,
} from './driver.ts'

const drivers: readonly McpDriver[] = [
  claudeDriver,
  codexDriver,
  geminiDriver,
  copilotDriver,
]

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

function unsupported(
  host: HostId,
  { scope }: DriverContext,
): UnsupportedTarget {
  return {
    kind: 'unsupported',
    reason: `MCP management is unsupported for ${host} in ${scope} scope.`,
  }
}
