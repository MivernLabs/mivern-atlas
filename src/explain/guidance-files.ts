import { join } from 'node:path'
import { hasClaudeImport, geminiImport } from '../guidance/index.ts'
import {
  codexHome,
  codexInstructionPaths,
  selectCodexInstructions,
  type RegisteredHost,
} from '../hosts/index.ts'
import {
  type ProjectContext,
  claudeInstructionPaths,
  type GuidanceReader,
  projectPathLabel,
  targets,
} from '../project/index.ts'
import { type ExplainedFile } from './types.ts'

type Inspect = {
  readonly read: GuidanceReader
  readonly add: (
    path: string,
    options?: {
      discovery?: ExplainedFile['discovery']
      group?: number | null
    },
  ) => void
}

export function projectGuidanceFiles(
  context: ProjectContext,
  host: RegisteredHost,
  options: {
    directories: readonly string[]
    scopeFolders: readonly string[]
    read: GuidanceReader
    codexFallbacks?: readonly string[] | undefined
    inheritedClaude?: boolean | undefined
  },
): ExplainedFile[] {
  const { directories, scopeFolders, read } = options

  const scopeDirectories = scopeFolders.map((folder) =>
    join(context.root, folder),
  )

  const groups = new Map(
    [context.root, ...scopeDirectories].map((directory, index) => [
      join(directory, 'AGENTS.md'),
      index,
    ]),
  )

  const files: ExplainedFile[] = []

  const add: Inspect['add'] = (path, options) => {
    const entry = read.file(path)

    if (!entry) return

    files.push({
      path: projectPathLabel(context, path),
      bytes: entry.bytes,
      group: options?.group ?? groups.get(path) ?? null,
      discovery: options?.discovery ?? 'automatic',
    })
  }

  if (host.id === 'codex') {
    for (const directory of directories) {
      const file = selectCodexInstructions(
        directory,
        read.codexFile,
        options.codexFallbacks,
      )

      if (file?.kind === 'unreadable') return []
      if (!file) continue

      const path = projectPathLabel(context, file.path)

      files.push({
        path,
        bytes: file.bytes,
        group: groups.get(file.path) ?? null,
        discovery: 'automatic',
      })
    }

    return files
  }

  if (host.id === 'claude') {
    const useAgentsFallback =
      !options.inheritedClaude &&
      !directories.some((directory) =>
        claudePaths(directory).some((path) => read.file(path)),
      )

    for (const directory of directories) {
      claudeFiles(directory, groups, { read, add }, useAgentsFallback)
    }

    return files
  }

  if (host.id === 'gemini') {
    for (const directory of directories) geminiFiles(directory, { read, add })

    return files
  }

  const guidance = host.projectGuidance

  for (const file of guidance?.extraRoot ?? []) add(join(context.root, file))

  for (const file of guidance?.rootPrecedence ?? ['AGENTS.md']) {
    const previous = files.length
    add(join(context.root, file))

    if (files.length > previous) break
  }

  if (guidance?.nestedAgents) {
    for (const directory of directories.slice(1)) {
      add(join(directory, 'AGENTS.md'))
    }
  } else {
    for (const directory of scopeDirectories) {
      add(join(directory, 'AGENTS.md'), { discovery: 'manual' })
    }
  }

  return files
}

function claudePaths(directory: string): readonly string[] {
  return [
    ...claudeInstructionPaths(directory),
    join(directory, 'CLAUDE.local.md'),
  ]
}

function claudeFiles(
  directory: string,
  groups: ReadonlyMap<string, number>,
  { read, add }: Inspect,
  useAgentsFallback: boolean,
): void {
  const agents = join(directory, 'AGENTS.md')
  const [, nested] = claudeInstructionPaths(directory)
  let importsAgents = false
  let readsAgentsThroughLink = false

  for (const path of claudePaths(directory)) {
    const file = read.file(path)

    if (!file) continue

    if (file.physical === read.file(agents)?.physical) {
      add(path, { group: groups.get(agents) ?? null })
      readsAgentsThroughLink = true
    } else {
      add(path)
      importsAgents ||= hasClaudeImport(read.text(path) ?? '', path === nested)
    }
  }

  if (!readsAgentsThroughLink && (useAgentsFallback || importsAgents))
    add(agents)
  if (useAgentsFallback) add(join(directory, '.claude/AGENTS.md'))
}

function geminiFiles(directory: string, { read, add }: Inspect): void {
  const gemini = join(directory, 'GEMINI.md')
  const agents = join(directory, 'AGENTS.md')
  const importsAgents = importsFile(gemini, agents, read)

  add(gemini)
  add(agents, { discovery: importsAgents ? 'automatic' : 'configuration' })
}

export function personalGuidanceFiles(
  context: ProjectContext,
  host: RegisteredHost,
  read: GuidanceReader,
): ExplainedFile[] {
  const files: ExplainedFile[] = []

  function add(
    path: string,
    group: number | null,
    discovery: ExplainedFile['discovery'] = 'automatic',
  ): void {
    const file = read.file(path)

    if (file) {
      files.push({
        path: projectPathLabel(context, path),
        bytes: file.bytes,
        group,
        discovery,
      })
    }
  }

  if (host.id === 'codex') {
    const [preferred, fallback] = codexInstructionPaths(
      codexHome(context.root, context.homeOverride),
    )

    const override = read.file(preferred)

    add(override && override.bytes > 0 ? preferred : fallback, 0)

    return files
  }

  const planned = targets(context, [host], '')
  const bridge = planned.find(({ section }) => section === geminiImport)
  const shared = planned.find(({ section }) => section !== geminiImport)

  const needsImport =
    bridge && shared && !importsFile(bridge.path, shared.path, read)

  for (const { path, section } of planned) {
    const isBridge = section === geminiImport
    const discovery = needsImport && !isBridge ? 'configuration' : 'automatic'

    add(path, isBridge ? null : 0, discovery)
  }

  const fallback = host.userGuidance?.fallback

  if (fallback && files.length === 0) add(join(context.root, fallback), null)

  for (const extra of host.userGuidance?.extra ?? []) {
    add(join(context.root, extra), null)
  }

  return files
}

function importsFile(
  path: string,
  target: string,
  read: GuidanceReader,
): boolean {
  const bridge = read.file(path)

  if (!bridge) return false

  return (
    bridge.physical === read.file(target)?.physical ||
    hasClaudeImport(read.text(path) ?? '', false)
  )
}
