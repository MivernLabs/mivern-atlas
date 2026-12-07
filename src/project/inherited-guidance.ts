import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileIdentity, inside, tryPhysicalPath } from '../files/index.ts'
import {
  type RegisteredHost,
  selectCodexInstructions,
  userHome,
} from '../hosts/index.ts'
import { label, type ProjectContext } from './context.ts'
import {
  totalGuidanceBytes,
  type GuidanceFileSize,
} from './guidance-budgets.ts'
import {
  type CodexDiscovery,
  codexDiscovery,
  geminiDiscovery,
} from './guidance-discovery.ts'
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
    readonly codex?: CodexDiscovery | undefined
  },
): InheritedGuidance | null {
  const rule = host.parentGuidance

  if (context.scope === 'user' || rule === undefined) return null

  const { directories, read } = options
  const selectedHome = userHome(options.home)
  const home = tryPhysicalPath(selectedHome) ?? selectedHome
  const start = directories.at(-1) ?? context.root

  const codex =
    host.id === 'codex'
      ? (options.codex ?? codexDiscovery(home, options.home, read.report))
      : undefined

  const gemini =
    host.id === 'gemini'
      ? geminiDiscovery(home, {
          workspace: context.root,
          override: options.home,
          report: read.report,
        })
      : undefined

  const walk = codex
    ? codexGuidanceDirectories(start, codex.markers)
    : ancestorDirectories(start, home, rule.boundary, gemini?.markers)

  if (!codex && rule.order !== 'nearest-first') walk.reverse()

  const parents = walk.filter((directory) => !inside(context.root, directory))

  if (codex) {
    const files: GuidanceFileSize[] = []

    for (const directory of parents) {
      const file = selectCodexInstructions(
        directory,
        (path) => read.codexFile(path, directory),
        codex.fallbacks,
      )

      if (file?.kind === 'unreadable') return { files: [], bytes: 0 }
      if (file?.kind === 'file')
        files.push({ path: label(context, file.path), bytes: file.bytes })
    }

    return { files, bytes: totalGuidanceBytes(files) }
  }

  const names = gemini?.files ?? rule.files
  const { selection } = rule
  const files = scan(names)

  if (gemini)
    files.sort((a, b) => {
      const first = resolve(context.root, a.path)
      const second = resolve(context.root, b.path)

      return first < second ? -1 : Number(first > second)
    })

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
          sameDirectory(directory, home) &&
          name === '.claude/CLAUDE.md'
        )
          continue

        const path = join(directory, name)
        const entry = read.inheritedFile(path, directory)

        if (!entry) continue

        const identity =
          host.id === 'factory'
            ? (fileIdentity(entry.physical) ?? entry.physical)
            : entry.physical

        if (seen.has(identity)) continue

        seen.add(identity)
        found.push({ path: label(context, path), bytes: entry.bytes })

        if (selection !== undefined) break
      }
    }

    return found
  }
}

function sameDirectory(first: string, second: string): boolean {
  return inside(first, second) && inside(second, first)
}

export function codexGuidanceDirectories(
  start: string,
  markers: readonly string[] | undefined,
): string[] {
  const walk = ancestorDirectories(start, start, 'marker', markers)

  return walk.length ? walk.reverse() : [start]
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

    if (stop === 'home' && sameDirectory(directory, home)) return directories
    if (
      stop === 'marker' &&
      markers.some((name) => existsSync(join(directory, name)))
    )
      return directories
    if (dirname(directory) === directory)
      return stop === 'filesystem' ? directories : []
  }
}
