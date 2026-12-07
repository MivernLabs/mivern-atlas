import { dirname } from 'node:path'
import { guidanceLimits, userHome } from '../hosts/index.ts'
import { type Manifest } from '../manifest/index.ts'
import { label, type ProjectContext } from './context.ts'
import {
  codexGuidanceChain,
  totalGuidanceBytes,
  type GuidanceFileSize,
} from './guidance-budgets.ts'
import { codexDiscovery } from './guidance-discovery.ts'
import { guidanceReader, type GuidanceDiagnostic } from './guidance-read.ts'
import { packSectionSizes } from './guidance-rules.ts'
import { targetHosts, targets } from './host-targets.ts'
import { type MeasuredGuidance } from './plan-guidance-writes.ts'
import { disableCommand, type ToggleGroup } from './toggles/index.ts'

type SectionSize = {
  path: string
  pack: string
  heading: string
  occurrence?: number
  bytes: number
  command: string | null
}

export type HostBudget = {
  host: keyof typeof guidanceLimits
  path: string
  bytes: number
  limit: number
  limitSource: 'default' | 'user-config' | 'host-limit'
  over: boolean
  files: readonly GuidanceFileSize[]
  inheritedOverage: readonly string[]
  largestSections: readonly SectionSize[]
  diagnostics: readonly GuidanceDiagnostic[]
}

export function measureHostBudgets(
  context: ProjectContext,
  manifest: Manifest,
  options: {
    measured: readonly MeasuredGuidance[]
    groups: { root: ToggleGroup; scopes: ReadonlyMap<string, ToggleGroup> }
    mode: 'current' | 'projected'
  },
): HostBudget[] {
  const { measured, groups, mode } = options
  const selected = targetHosts(context, manifest)
  const byLabel = new Map(measured.map((entry) => [entry.target.file, entry]))
  const budgets: HostBudget[] = []
  const ranked = new Map<string, SectionSize[]>()

  const codex = selected.find(({ id }) => id === 'codex')

  if (context.scope === 'project' && codex) {
    const settingsReader = guidanceReader((path) => label(context, path))

    const settings = codexDiscovery(
      userHome(context.homeOverride),
      context.homeOverride,
      settingsReader.report,
    )

    const limit = settings.budget ?? guidanceLimits.codex

    const limitSource =
      settings.budget === undefined ? 'default' : 'user-config'

    const projected =
      mode === 'projected'
        ? new Map(
            measured.map(({ target, projected }) => [target.path, projected]),
          )
        : undefined

    for (const { target } of measured) {
      const read = guidanceReader((path) => label(context, path))

      const { files, local, inherited, diagnostics } = codexGuidanceChain(
        context,
        {
          directory: dirname(target.path),
          projected,
          read,
          discovery: settings,
        },
      )

      if (files.length === 0) continue

      const bytes = totalGuidanceBytes(files)
      const over = bytes > limit

      const inheritedOverage =
        over && totalGuidanceBytes(local) <= limit
          ? inherited.filter(({ bytes }) => bytes > 0).map(({ path }) => path)
          : []

      budgets.push({
        host: 'codex',
        path: target.file,
        bytes,
        limit,
        limitSource,
        over,
        files,
        inheritedOverage,
        largestSections: over ? largestSections(local) : [],
        diagnostics: [...settingsReader.diagnostics, ...diagnostics],
      })
    }
  }

  const antigravity = selected.find(({ id }) => id === 'antigravity')

  if (antigravity) {
    const personalPaths =
      context.scope === 'user'
        ? new Set(targets(context, [antigravity], '').map(({ path }) => path))
        : undefined

    for (const entry of measured) {
      const { target } = entry

      if (personalPaths && !personalPaths.has(target.path)) continue

      const bytes = entry[mode]

      if (bytes === undefined) continue

      const limit = guidanceLimits.antigravity
      const over = bytes > limit
      const files = [{ path: target.file, bytes }]

      budgets.push({
        host: 'antigravity',
        path: target.file,
        bytes,
        limit,
        limitSource: 'host-limit',
        over,
        files,
        inheritedOverage: [],
        largestSections: over ? largestSections(files) : [],
        diagnostics: [],
      })
    }
  }

  return budgets

  function largestSections(files: readonly GuidanceFileSize[]): SectionSize[] {
    return files
      .flatMap(({ path }) => sectionsIn(path))
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 3)
  }

  function sectionsIn(path: string): SectionSize[] {
    const cached = ranked.get(path)

    if (cached) return cached

    const entry = byLabel.get(path)

    if (!entry) return []

    const { target, newline } = entry

    const group =
      target.folder === undefined
        ? groups.root
        : groups.scopes.get(target.folder)

    if (!group) return []

    const sections: SectionSize[] = []

    for (const [pack, toggles] of Object.entries(group.toggles)) {
      for (const { enabled, heading, occurrence, bytes } of packSectionSizes(
        toggles,
        newline,
      )) {
        if (!enabled) continue

        const command = disableCommand(context, {
          pack,
          folder: target.folder,
          entry: occurrence === undefined ? heading : { heading, occurrence },
        })

        sections.push({
          path,
          pack,
          heading,
          ...(occurrence === undefined ? {} : { occurrence }),
          bytes,
          command: command ?? null,
        })
      }
    }

    const largest = sections.sort((a, b) => b.bytes - a.bytes).slice(0, 3)
    ranked.set(path, largest)

    return largest
  }
}
