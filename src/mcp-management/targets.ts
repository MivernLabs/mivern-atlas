import { allHosts, detectHosts, type HostId } from '../hosts/index.ts'
import { type Manifest, type McpServerSelection } from '../manifest/index.ts'
import { openCodeDriver } from './opencode.ts'
import { museDriver } from './muse.ts'
import { factoryDriver } from './factory.ts'
import { clineDriver } from './cline.ts'
import { ampDriver } from './amp.ts'
import { claudeDriver } from './claude.ts'
import { codexDriver } from './codex.ts'
import { copilotDriver } from './copilot.ts'
import { devinDriver } from './devin.ts'
import { geminiDriver } from './gemini.ts'
import { gooseDriver } from './goose.ts'
import { zedDriver } from './zed.ts'
import {
  antigravityDriver,
  cursorDriver,
  junieDriver,
  kiroDriver,
} from './json-file-driver.ts'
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
  cursorDriver,
  kiroDriver,
  junieDriver,
  antigravityDriver,
  ampDriver,
  clineDriver,
  factoryDriver,
  museDriver,
  openCodeDriver,
  zedDriver,
  devinDriver,
  gooseDriver,
]

export function selectedHosts(
  context: DriverContext,
  manifest: Manifest,
): (server?: McpServerSelection) => readonly HostId[] {
  let defaults: readonly HostId[] | undefined

  return (server) => {
    const hosts = server?.hosts

    if (hosts !== undefined) return [...new Set(hosts)]

    defaults ??=
      manifest.hosts ??
      (context.scope === 'project'
        ? allHosts
        : detectHosts(
            context.home,
            process.env.PATH ?? '',
            context.root,
            context.homeOverride,
          ))

    return [...new Set(defaults)]
  }
}

type Target = DriverTarget | UnsupportedTarget | FailedTarget

export function resolveMcpHosts(
  context: DriverContext,
  requested: readonly HostId[],
  all: boolean,
): { hosts: HostId[] } | { unsupported: string } {
  const targetFor = targetLookup(context)

  for (const host of requested) {
    const target = targetFor(host)

    if (target.kind === 'unsupported') return { unsupported: target.reason }
  }

  return {
    hosts: all
      ? allHosts.filter((host) => targetFor(host).kind !== 'unsupported')
      : [...new Set(requested)],
  }
}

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
  const reason = `MCP management is unsupported for ${host} in ${scope} scope.`

  return { kind: 'unsupported', reason, shortReason: reason }
}
