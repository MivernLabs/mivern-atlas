import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { readBytes, readOptional, stat } from '../files/index.ts'
import { hasClaudeImport, geminiImport } from '../guidance/index.ts'
import { type HostId, type RegisteredHost } from '../hosts/index.ts'
import {
  type ProjectContext,
  claudeFiles,
  claudeImportsAgents,
  codexGuidanceChain,
  hostDestination,
  label,
  targets,
} from '../project/index.ts'
import { type ExplainedFile } from './types.ts'

// These hosts can discover scoped AGENTS.md when working in its folder.
const scopedReaders = new Set<HostId>([
  'copilot',
  'cursor',
  'amp',
  'goose',
  'factory',
])

const zedInstructions = [
  '.rules',
  '.cursorrules',
  '.clinerules',
  '.github/copilot-instructions.md',
  'AGENTS.md',
]

export function projectGuidanceFiles(
  context: ProjectContext,
  host: RegisteredHost,
  options: {
    folder: string | undefined
    directories: string[]
    scopes: string[]
  },
): ExplainedFile[] {
  const { folder, directories, scopes } = options

  const groups = new Map(
    [context.root, ...scopes.map((scope) => join(context.root, scope))].map(
      (directory, index) => [
        label(context, join(directory, 'AGENTS.md')),
        index,
      ],
    ),
  )

  const files = new Map<string, ExplainedFile>()

  if (host.id === 'codex') {
    return codexGuidanceChain(context, folder).map(({ path, bytes }) => ({
      path,
      bytes,
      group: groups.get(path) ?? null,
      discovery: 'automatic',
    }))
  }

  function add(
    path: string,
    discovery: ExplainedFile['discovery'] = 'automatic',
  ): void {
    const file = label(context, path)
    const entry = stat(path)

    if (entry?.isFile()) {
      files.set(file, {
        path: file,
        bytes: entry.size,
        group: groups.get(file) ?? null,
        discovery,
      })
    }
  }

  if (host.id === 'claude') {
    for (const directory of directories) {
      const agents = join(directory, 'AGENTS.md')
      const bridges = claudeFiles(context, directory)
      let imported = bridges.length === 0

      for (const path of bridges) {
        const imports = claudeImportsAgents(path, directory)

        if (imports && stat(path)?.isSymbolicLink()) {
          const file = label(context, path)
          const bytes = stat(realpathSync(path))?.size

          if (bytes !== undefined)
            files.set(file, {
              path: file,
              bytes,
              group: groups.get(label(context, agents)) ?? null,
              discovery: 'automatic',
            })
        } else {
          add(path)
          imported ||= imports
        }
      }

      if (imported) add(agents)
    }

    return [...files.values()]
  }

  if (host.id === 'zed') {
    const path = zedInstructions
      .map((file) => join(context.root, file))
      .find((path) => stat(path)?.isFile())

    if (path !== undefined) add(path)

    return [...files.values()]
  }

  if (host.id === 'gemini') {
    for (const directory of directories) {
      const gemini = join(directory, 'GEMINI.md')
      const agents = join(directory, 'AGENTS.md')
      const text = readOptional(gemini)

      add(gemini)

      add(
        agents,
        hasClaudeImport(text ?? '', false) ? 'automatic' : 'configuration',
      )
    }

    return [...files.values()]
  }

  if (host.id === 'antigravity') add(join(context.root, 'GEMINI.md'))

  add(join(context.root, 'AGENTS.md'))

  for (const scope of scopes) {
    add(
      join(context.root, scope, 'AGENTS.md'),
      scopedReaders.has(host.id) ? 'automatic' : 'manual',
    )
  }

  return [...files.values()]
}

export function personalGuidanceFiles(
  context: ProjectContext,
  host: RegisteredHost,
): ExplainedFile[] {
  const files: ExplainedFile[] = []
  const planned = targets(context, [host], '')

  for (const { path, file, boundary, section } of planned) {
    const bytes = readBytes(hostDestination(context, path, boundary))?.length

    if (bytes === undefined) continue

    files.push({
      path: file,
      bytes,
      group: section === geminiImport ? null : 0,
      discovery: 'automatic',
    })
  }

  const extra =
    host.id === 'antigravity'
      ? join(context.root, '.gemini', 'GEMINI.md')
      : host.id === 'opencode' && files.length === 0
        ? join(context.root, '.claude', 'CLAUDE.md')
        : undefined

  if (extra !== undefined) {
    const file = hostDestination(context, extra)
    const bytes = readBytes(file)?.length

    if (bytes !== undefined)
      files.push({
        path: label(context, extra),
        bytes,
        group: null,
        discovery: 'automatic',
      })
  }

  if (host.id === 'gemini') {
    const bridge = planned.find(({ section }) => section === geminiImport)
    const shared = files.find(({ group }) => group === 0)

    if (bridge && shared) {
      const text = readOptional(
        hostDestination(context, bridge.path, bridge.boundary),
      )

      if (!hasClaudeImport(text ?? '', false))
        shared.discovery = 'configuration'
    }
  }

  return files
}
