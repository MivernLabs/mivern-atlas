import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { mark, toned, type OutputLine } from '../output/index.ts'
import { type Manifest } from '../manifest/index.ts'
import {
  detectHosts,
  ignoredHostHomes,
  hosts,
  type RegisteredHost,
  userInstruction,
  codexHome,
  copilotHome,
} from '../hosts/index.ts'
import {
  type GuidanceTarget,
  geminiImport,
  codexConfig,
  hasClaudeImport,
} from '../guidance/index.ts'
import {
  inside,
  pathValue,
  portablePath,
  hostWritePath,
  stat,
  readBytes,
  readOptional,
  type DestinationPlan,
} from '../files/index.ts'
import { type FileResult } from './report.ts'
import { type FileWrite } from './write-plan.ts'
import { type ProjectContext, label } from './context.ts'

export function targetHosts(
  context: ProjectContext,
  manifest: Manifest,
): RegisteredHost[] {
  if (context.scope === 'project') return []

  const ids =
    manifest.hosts ??
    detectHosts(
      context.root,
      process.env.PATH ?? '',
      context.cwd,
      context.homeOverride,
    )

  return (hosts as readonly RegisteredHost[]).filter(({ id }) =>
    ids.includes(id),
  )
}

export function projectBudgetHosts(manifest: Manifest): RegisteredHost[] {
  return manifest.hosts === undefined
    ? [...hosts]
    : hosts.filter(({ id }) => manifest.hosts?.includes(id))
}

export function targets(
  context: ProjectContext,
  hosts: RegisteredHost[],
  section: string,
): GuidanceTarget[] {
  if (context.scope === 'project') {
    return [
      { path: join(context.root, 'AGENTS.md'), file: 'AGENTS.md', section },
    ]
  }

  const targets: GuidanceTarget[] = []

  for (const host of hosts) {
    const path = userInstruction(host, context.root, context.homeOverride)

    if (!path) continue

    const boundary =
      host.id === 'codex'
        ? overrideBoundary(context, 'codex')
        : host.id === 'copilot'
          ? overrideBoundary(context, 'copilot')
          : undefined

    targets.push({
      path,
      file: label(context, path),
      section: host.id === 'gemini' ? geminiImport : section,
      whole: host.id === 'cline',
      boundary,
    })

    if (host.id === 'gemini') {
      const shared = join(context.root, '.gemini', 'AGENTS.md')
      targets.push({ path: shared, file: label(context, shared), section })
    }
  }

  // Gemini imports the same file that Antigravity reads directly.
  return [...new Map(targets.map((target) => [target.path, target])).values()]
}

export function codexPath(
  context: ProjectContext,
  hosts: RegisteredHost[],
): string | undefined {
  if (hosts.some(({ id }) => id === 'codex')) {
    return join(codexHome(context.root, context.homeOverride), 'config.toml')
  }
}

export function overrideBoundary(
  context: ProjectContext,
  host: 'codex' | 'copilot',
): string | undefined {
  const home =
    host === 'codex'
      ? codexHome(context.root, context.homeOverride)
      : copilotHome(context.root, context.homeOverride)

  return inside(context.root, home) ||
    inside(pathValue(context.root).resolved, home)
    ? undefined
    : home
}

export function hostDestination(
  context: ProjectContext,
  path: string,
  options?: {
    boundary?: string | undefined
    originalLink?: string | undefined
  },
): string {
  return hostWritePath(context.root, path, context.scope === 'user', options)
}

export function unsupported(
  context: ProjectContext,
  selected: RegisteredHost[],
): OutputLine[] {
  const ignored =
    context.scope === 'user' ? projectHostWarnings(context, selected) : []

  return [
    ...ignored.map((message) => toned('warning', message)),
    ...selected
      .filter((host) => !host.userInstruction)
      .map((host) => toned('warning', `${host.name}: unsupported, skipped.`)),
  ]
}

export function projectHostWarnings(
  context: ProjectContext,
  selected: RegisteredHost[],
): string[] {
  return ignoredHostHomes(
    context.root,
    context.homeOverride,
    selected.map(({ id }) => id),
  )
}

export function isClaudeBridgeLink(path: string, directory: string): boolean {
  return (
    stat(path)?.isSymbolicLink() === true &&
    realpathSync(path) === join(realpathSync(directory), 'AGENTS.md')
  )
}

export function claudeInstructionPaths(
  directory: string,
): readonly [string, string] {
  return [join(directory, 'CLAUDE.md'), join(directory, '.claude', 'CLAUDE.md')]
}

export function claudeFiles(
  context: ProjectContext,
  base = context.root,
): string[] {
  const [root, nested] = claudeInstructionPaths(base)
  const directory = join(base, '.claude')

  return [
    ...(stat(root) ? [root] : []),
    ...(stat(directory)?.isDirectory() && stat(nested) ? [nested] : []),
  ]
}

export function claudeImportsAgents(path: string, directory: string): boolean {
  if (stat(path)?.isSymbolicLink()) return isClaudeBridgeLink(path, directory)

  return hasClaudeImport(
    readOptional(path) ?? '',
    path !== join(directory, 'CLAUDE.md'),
  )
}

export function planCodexConfig(
  context: ProjectContext,
  options: {
    hosts: RegisteredHost[]
    destinations: DestinationPlan
    writes: FileWrite[]
    messages: OutputLine[]
    dryRun?: boolean
    files: FileResult[] | undefined
  },
): void {
  const { hosts, destinations, writes, messages, dryRun, files } = options
  const configPath = codexPath(context, hosts)

  if (configPath !== undefined) {
    const boundary = overrideBoundary(context, 'codex')
    const destination = hostDestination(context, configPath, { boundary })
    destinations.add(configPath, destination)
    const file = label(context, configPath)
    const current = readBytes(destination)
    const config = codexConfig(current, file)

    const route =
      destination === configPath
        ? file
        : portablePath(`${configPath} -> ${destination}`)

    if (files) {
      files.push({ path: route, changed: config.replacement !== undefined })
    }

    if (config.replacement !== undefined) {
      messages.push([
        `${files ? '  ' : ''}${dryRun ? 'Would set' : 'Set'} project_doc_max_bytes = 65536 in `,
        mark('path', route),
        '.',
      ])

      writes.push({
        path: configPath,
        destination,
        file,
        current,
        value: config.replacement,
        // The setting goes at the start of the file, after any BOM.
        owned: { before: undefined, after: config.added },
        boundary,
      })
    } else if (!files && destination !== configPath) {
      messages.push(['Current: ', mark('path', route)])
    }
  }
}
