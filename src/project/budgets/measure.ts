import { dirname } from 'node:path'
import {
  guidanceLimits,
  userHome,
  type RegisteredHost,
} from '../../hosts/index.ts'
import { tryPhysicalPath } from '../../files/index.ts'
import { packToggles, rulesLabel } from '../../guidance/index.ts'
import { type Manifest } from '../../manifest/index.ts'
import { homePathLabel, label, type ProjectContext } from '../context.ts'
import { codexDiscovery, type CodexDiscovery } from '../guidance-discovery.ts'
import {
  guidanceReader,
  type GuidanceDiagnostic,
  type GuidanceReader,
} from '../guidance-read.ts'
import { packSectionSizes } from '../guidance-rules.ts'
import { projectBudgetHosts, targets } from '../host-targets.ts'
import { type MeasuredGuidance } from '../plan-guidance-writes.ts'
import { disableCommand, type ToggleGroup } from '../toggles/index.ts'
import {
  codexGuidanceChain,
  totalGuidanceBytes,
  type GuidanceFileSize,
} from './chain.ts'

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
  status: 'measured' | 'disabled' | 'unreadable'
  over: boolean
  files: readonly GuidanceFileSize[]
  inheritedOverage: readonly string[]
  largestSections: readonly SectionSize[]
  diagnostics: readonly GuidanceDiagnostic[]
}

type RulesRecovery =
  | { kind: 'rules-folders'; paths: readonly string[] }
  | { kind: 'other-content'; files: readonly GuidanceFileSize[] }

export type HostBudgetReport = HostBudget & {
  overageLevel: 'fail' | 'warn'
  rulesRecovery?: RulesRecovery
}

export type CodexBudgetSettings = {
  config: CodexDiscovery
  read: GuidanceReader
  pathLabel: (path: string) => string
}

export function readCodexBudgetSettings(
  context: ProjectContext,
): CodexBudgetSettings {
  const home = userHome(context.homeOverride)
  const physicalHome = tryPhysicalPath(home) ?? home

  const pathLabel = (path: string): string => {
    const label = homePathLabel(home, path)

    return label.startsWith('~/') ? label : homePathLabel(physicalHome, path)
  }

  const read = guidanceReader(pathLabel)
  const config = codexDiscovery(home, context.homeOverride, read.report)

  return { config, read, pathLabel }
}

export function measureHostBudgets(
  context: ProjectContext,
  manifest: Manifest,
  options: {
    measured: readonly MeasuredGuidance[]
    groups: { root: ToggleGroup; scopes: ReadonlyMap<string, ToggleGroup> }
    mode: 'current' | 'projected'
    personalHosts: RegisteredHost[]
    codexSettings?: (() => CodexBudgetSettings) | undefined
  },
): HostBudgetReport[] {
  const { measured, groups, mode, personalHosts } = options

  const selected =
    context.scope === 'project' ? projectBudgetHosts(manifest) : personalHosts

  // Project selection already filters to the listed hosts when hosts is set.
  // Personal targets signal host use, so user scope always fails on overages.
  const overageLevel =
    context.scope === 'user' || manifest.hosts !== undefined ? 'fail' : 'warn'

  const byLabel = new Map(measured.map((entry) => [entry.target.file, entry]))
  const budgets: HostBudgetReport[] = []
  const ranked = new Map<string, SectionSize[]>()

  const codex = selected.find(({ id }) => id === 'codex')

  if (context.scope === 'project' && codex) {
    const {
      config: settings,
      read: settingsReader,
      pathLabel,
    } = options.codexSettings?.() ?? readCodexBudgetSettings(context)

    const limit = settings.budget ?? guidanceLimits.codex

    const limitSource =
      settings.budget === undefined ? 'default' : 'user-config'

    const projected =
      mode === 'projected'
        ? new Map(
            measured.map(({ target, projected }) => [target.path, projected]),
          )
        : undefined

    let reportedSettings = 0

    for (const { target } of measured) {
      if (limit === 0) {
        budgets.push({
          host: 'codex',
          path: target.file,
          status: 'disabled',
          bytes: 0,
          limit,
          limitSource,
          over: false,
          overageLevel,
          files: [],
          inheritedOverage: [],
          largestSections: [],
          diagnostics: [
            ...settingsReader.diagnostics,
            {
              path: pathLabel(settings.configPath),
              message: 'project_doc_max_bytes is set to 0.',
            },
          ],
        })

        break
      }

      const read = guidanceReader((path) => label(context, path))

      const { files, local, inherited, diagnostics } = codexGuidanceChain(
        context,
        {
          directory: dirname(target.path),
          projected,
          read,
          discovery: settings,
          reportSettings: settingsReader.report,
        },
      )

      const sharedDiagnostics =
        settingsReader.diagnostics.slice(reportedSettings)

      if (
        files.length === 0 &&
        !diagnostics.length &&
        !sharedDiagnostics.length
      )
        continue

      const bytes = totalGuidanceBytes(files)
      const over = bytes > limit

      const inheritedOverage =
        over && totalGuidanceBytes(local) <= limit
          ? inherited.filter(({ bytes }) => bytes > 0).map(({ path }) => path)
          : []

      budgets.push({
        host: 'codex',
        path: target.file,
        status: read.codexUnavailable ? 'unreadable' : 'measured',
        bytes,
        limit,
        limitSource,
        over,
        overageLevel,
        files,
        inheritedOverage,
        largestSections: over ? largestSections(local) : [],
        diagnostics: [...sharedDiagnostics, ...diagnostics],
        ...(over && { rulesRecovery: rulesRecovery(files, limit) }),
      })

      reportedSettings = settingsReader.diagnostics.length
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
        status: 'measured',
        bytes,
        limit,
        limitSource: 'host-limit',
        over,
        overageLevel,
        files,
        inheritedOverage: [],
        largestSections: over ? largestSections(files) : [],
        diagnostics: [],
        ...(over && { rulesRecovery: rulesRecovery(files, limit) }),
      })
    }
  }

  return budgets

  function rulesRecovery(
    files: readonly GuidanceFileSize[],
    limit: number,
  ): RulesRecovery {
    const folders = new Set<string>()
    const otherContent: GuidanceFileSize[] = []

    for (const file of files) {
      const entry = byLabel.get(file.path)
      const managedBytes = entry?.sectionBytes[mode] ?? 0
      const otherBytes = file.bytes - managedBytes

      if (entry && managedBytes > 0)
        folders.add(rulesLabel(context.scope, entry.target.folder) + '/')
      if (otherBytes > 0)
        otherContent.push({ path: file.path, bytes: otherBytes })
    }

    return totalGuidanceBytes(otherContent) >= limit
      ? { kind: 'other-content', files: otherContent }
      : { kind: 'rules-folders', paths: [...folders] }
  }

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

    for (const [pack, selection] of Object.entries(group.packs)) {
      const toggles =
        group.toggles[pack] ?? packToggles(selection.pack.markdown, [])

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
