import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { inside } from '../../files/index.ts'
import {
  guidanceLimits,
  selectCodexInstructions,
  userHome,
} from '../../hosts/index.ts'
import { codexConfigMarker } from '../codex-project-config.ts'
import { type ProjectContext, label } from '../context.ts'
import {
  type CodexDiscovery,
  codexDiscovery,
  codexProjectFallbacks,
} from '../guidance-discovery.ts'
import {
  type GuidanceDiagnostic,
  guidanceReader,
  type GuidanceReader,
} from '../guidance-read.ts'

export type GuidanceFileSize = { path: string; bytes: number }

type CodexChain = {
  files: GuidanceFileSize[]
  local: GuidanceFileSize[]
  inherited: GuidanceFileSize[]
  diagnostics: readonly GuidanceDiagnostic[]
}

export function codexGuidanceChain(
  context: ProjectContext,
  options: {
    directory?: string | undefined
    home?: string | undefined
    projected?: ReadonlyMap<string, number> | undefined
    read?: GuidanceReader | undefined
    discovery?: CodexDiscovery | undefined
    reportSettings?: GuidanceReader['report'] | undefined
  } = {},
): CodexChain {
  const {
    directory = context.root,
    home = context.homeOverride,
    projected,
  } = options

  const read = options.read ?? guidanceReader((path) => label(context, path))

  const reportSettings = options.reportSettings ?? read.report

  const discovery =
    options.discovery ?? codexDiscovery(userHome(home), home, reportSettings)

  const walk = codexGuidanceDirectories(directory, discovery.markers)

  const fallbacks = discovery.projects
    ? codexProjectFallbacks(
        discovery,
        codexGuidanceDirectories(
          directory,
          discovery.markers,
          codexConfigMarker,
        ),
        reportSettings,
      )
    : discovery.fallbacks

  const inherited: GuidanceFileSize[] = []
  const local: GuidanceFileSize[] = []

  for (const folder of walk) {
    const inProject = inside(context.root, folder)

    const candidate = selectCodexInstructions(
      folder,
      (path) => {
        const bytes = projected?.get(path)

        return bytes === undefined
          ? read.codexFile(path, inProject ? undefined : folder)
          : { kind: 'file' as const, path, bytes }
      },
      fallbacks,
    )

    if (candidate?.kind === 'unreadable')
      return {
        files: [],
        local: [],
        inherited: [],
        diagnostics: read.diagnostics,
      }

    if (candidate) {
      const files = inProject ? local : inherited

      files.push({
        path: label(context, candidate.path),
        bytes: candidate.bytes,
      })
    }
  }

  return {
    files: [...inherited, ...local],
    local,
    inherited,
    diagnostics: read.diagnostics,
  }
}

function codexGuidanceDirectories(
  start: string,
  markers: readonly string[] = ['.git'],
  matches = (directory: string, name: string): boolean =>
    existsSync(join(directory, name)),
): string[] {
  if (markers.length === 0) return [start]

  const walk: string[] = []

  for (let directory = start; ; directory = dirname(directory)) {
    walk.push(directory)

    if (markers.some((name) => matches(directory, name))) return walk.reverse()
    if (dirname(directory) === directory) return [start]
  }
}

export function totalGuidanceBytes(
  files: readonly { bytes: number }[],
): number {
  return files.reduce((sum, file) => sum + file.bytes, 0)
}

export type GuidanceBudget = {
  host: keyof typeof guidanceLimits
  limit: number
  bytes: number
  files: GuidanceFileSize[]
}

export function guidanceBudget(
  host: GuidanceBudget['host'],
  files: GuidanceFileSize[],
): GuidanceBudget {
  return {
    host,
    limit: guidanceLimits[host],
    bytes: totalGuidanceBytes(files),
    files,
  }
}
