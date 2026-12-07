import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { inside, tryPhysicalPath } from '../files/index.ts'
import { type RegisteredHost, userHome } from '../hosts/index.ts'
import { label, type ProjectContext } from './context.ts'
import {
  totalGuidanceBytes,
  type GuidanceFileSize,
} from './guidance-budgets.ts'
import { codexDiscovery, geminiDiscovery } from './guidance-discovery.ts'
import { type GuidanceReader } from './guidance-read.ts'

export type InheritedGuidance = {
  readonly files: readonly GuidanceFileSize[]
  readonly bytes: number
}

type ParentRule = NonNullable<RegisteredHost['parentGuidance']>

export function inheritedGuidance(
  context: ProjectContext,
  host: RegisteredHost,
  options: {
    readonly directories: readonly string[]
    readonly home?: string | undefined
    readonly read: GuidanceReader
  },
): InheritedGuidance | null {
  const rule = host.parentGuidance

  if (context.scope === 'user' || rule === undefined) return null

  const { directories, read } = options
  const selectedHome = userHome(options.home)
  const home = tryPhysicalPath(selectedHome) ?? selectedHome
  const start = directories.at(-1) ?? context.root

  const codex =
    host.id === 'codex' ? codexDiscovery(home, options.home) : undefined

  const gemini = host.id === 'gemini' ? geminiDiscovery(home, start) : undefined

  const parents = ancestorDirectories(
    start,
    home,
    rule.boundary,
    codex?.markers ?? gemini?.markers,
  ).filter((directory) => !inside(context.root, directory))

  if (rule.order !== 'nearest-first') parents.reverse()

  const names = gemini?.files ?? [...rule.files, ...(codex?.fallbacks ?? [])]
  const { selection } = rule
  const files = scan(names)

  // A project Claude file at any level disables its AGENTS.md fallback.
  if (
    host.id === 'claude' &&
    files.length === 0 &&
    !directories.some((directory) =>
      names.some((name) => read.file(join(directory, name))),
    )
  ) {
    files.push(...scan(['AGENTS.md', '.claude/AGENTS.md']))
  }

  return { files, bytes: totalGuidanceBytes(files) }

  function scan(names: readonly string[]): GuidanceFileSize[] {
    const found: GuidanceFileSize[] = []

    for (const directory of parents) {
      const seen = new Set<string>()

      for (const name of names) {
        if (
          host.id === 'claude' &&
          directory === home &&
          name === '.claude/CLAUDE.md'
        )
          continue

        const path = join(directory, name)
        const entry = read.inheritedFile(path, directory)

        if (!entry || seen.has(entry.physical)) continue
        if (selection === 'first-nonempty' && entry.bytes === 0) continue

        seen.add(entry.physical)
        found.push({ path: label(context, path), bytes: entry.bytes })

        if (selection !== undefined) break
      }
    }

    return found
  }
}

function ancestorDirectories(
  start: string,
  home: string,
  boundary: ParentRule['boundary'],
  markers: readonly string[] = ['.git'],
): string[] {
  const inHome = inside(home, start)

  const stop =
    boundary === 'home-or-marker' ? (inHome ? 'home' : 'marker') : boundary

  if (stop === 'home' && !inHome) return []
  if (stop === 'marker' && markers.length === 0) return []

  const directories: string[] = []

  for (let directory = start; ; directory = dirname(directory)) {
    directories.push(directory)

    if (stop === 'home' && directory === home) return directories
    if (
      stop === 'marker' &&
      markers.some((name) => existsSync(join(directory, name)))
    )
      return directories
    if (dirname(directory) === directory)
      return stop === 'filesystem' ? directories : []
  }
}
