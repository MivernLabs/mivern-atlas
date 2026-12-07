import { dirname, join } from 'node:path'
import { casePathKey, diskCase, tryPhysicalPath } from '../files/index.ts'
import { codexHome } from '../hosts/index.ts'
import { codexBudgetValue } from '../guidance/index.ts'
import { record } from '../json/index.ts'
import { trustedCodexConfigDirectories } from './codex-project-config.ts'
import {
  readSettings,
  type SettingsReporter,
  safeRelative,
  settingList,
} from './host-settings.ts'

export type CodexDiscovery = {
  readonly markers: readonly string[] | undefined
  readonly fallbacks: readonly string[]
  readonly budget: number | undefined
  readonly projects?: Readonly<Record<string, unknown>>
  readonly configPath?: string
  readonly projectLayers: Map<string, ProjectLayer>
}

type ProjectLayer = {
  fallbacks: readonly string[] | undefined
  diagnostics: readonly string[]
}

export function codexDiscovery(
  home: string,
  override: string | undefined,
  report: SettingsReporter,
): CodexDiscovery {
  const defaults =
    'Atlas uses .git for project_root_markers, no fallback filenames and a 32,768-byte default budget.'

  let path = join(home, '.codex', 'config.toml')

  try {
    path = join(codexHome(home, override), 'config.toml')
    path = tryPhysicalPath(path) ?? path
  } catch {
    report(path, `Atlas could not resolve the Codex home. ${defaults}`)

    return {
      markers: undefined,
      fallbacks: [],
      budget: undefined,
      projectLayers: new Map(),
    }
  }

  const source = readSettings(path, Bun.TOML.parse, defaults, report)
  const settings = source?.settings
  const value = settings?.project_doc_max_bytes
  const budget = source && codexBudgetValue(source.text, value)

  if (value !== undefined && budget === undefined)
    report(
      path,
      'project_doc_max_bytes must be a nonnegative integer. Atlas uses the 32,768-byte default budget.',
    )

  const markers = settingList(settings?.project_root_markers, {
    path,
    field: 'project_root_markers',
    fallback: '.git',
    report,
  })

  const safeMarkers = markers?.filter(safeRelative)

  if (safeMarkers && safeMarkers.length !== markers?.length) {
    report(
      path,
      safeMarkers.length
        ? 'Atlas skips unsafe project_root_markers and uses the remaining markers.'
        : 'Atlas skips unsafe project_root_markers and uses the working directory as the root.',
    )
  }

  return {
    markers: safeMarkers,
    budget,
    fallbacks:
      codexFallbacks(
        settings?.project_doc_fallback_filenames,
        path,
        'no fallback filenames',
        report,
      ) ?? [],
    ...(record(settings?.projects) && { projects: settings.projects }),
    configPath: path,
    projectLayers: new Map(),
  }
}

export function codexProjectFallbacks(
  discovery: CodexDiscovery,
  walk: readonly string[],
  report: SettingsReporter,
): readonly string[] {
  const { projects, configPath, projectLayers } = discovery

  if (!projects) return discovery.fallbacks

  let fallbacks = discovery.fallbacks
  const userPathKey = configPath && casePathKey(diskCase(dirname(configPath)))

  for (const directory of trustedCodexConfigDirectories(projects, walk)) {
    const path = join(directory, '.codex', 'config.toml')

    const physical = tryPhysicalPath(path) ?? path

    if (
      configPath &&
      userPathKey &&
      userPathKey(physical) === userPathKey(configPath)
    )
      continue

    let layer = projectLayers.get(path)

    if (!layer) {
      const diagnostics: string[] = []

      const diagnose: SettingsReporter = (_, message) => {
        diagnostics.push(message)
      }

      const previous = 'the fallback filenames from earlier settings'

      const settings = readSettings(
        path,
        Bun.TOML.parse,
        `Atlas uses ${previous}.`,
        diagnose,
      )

      layer = {
        fallbacks: codexFallbacks(
          settings?.settings.project_doc_fallback_filenames,
          path,
          previous,
          diagnose,
        ),
        diagnostics,
      }

      projectLayers.set(path, layer)
    }

    for (const message of layer.diagnostics) report(path, message)
    fallbacks = layer.fallbacks ?? fallbacks
  }

  return fallbacks
}

function codexFallbacks(
  value: unknown,
  path: string,
  fallback: string,
  report: SettingsReporter,
): readonly string[] | undefined {
  const names = settingList(value, {
    path,
    field: 'project_doc_fallback_filenames',
    fallback,
    report,
  })

  const safe = names?.filter(
    (name) =>
      safeRelative(name) && !name.includes('/') && name !== '.' && name !== '',
  )

  if (safe && safe.length !== names?.length)
    report(
      path,
      safe.length
        ? 'Atlas skips invalid project_doc_fallback_filenames and uses the remaining names.'
        : 'Atlas skips invalid project_doc_fallback_filenames and uses no fallback filenames.',
    )

  return safe
}
