import { join } from 'node:path'
import { tryPhysicalPath } from '../files/index.ts'
import { codexHome } from '../hosts/index.ts'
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
  readonly projects?: Readonly<Record<string, unknown>>
  readonly configPath?: string
}

export function codexDiscovery(
  home: string,
  override: string | undefined,
  report: SettingsReporter,
): CodexDiscovery {
  const defaults =
    'Atlas uses .git for project_root_markers and no fallback filenames.'

  let path = join(home, '.codex', 'config.toml')

  try {
    path = join(codexHome(home, override), 'config.toml')
    path = tryPhysicalPath(path) ?? path
  } catch {
    report(path, `Atlas could not resolve the Codex home. ${defaults}`)

    return { markers: undefined, fallbacks: [] }
  }

  const settings = readSettings(path, Bun.TOML.parse, defaults, report)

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
    fallbacks:
      codexFallbacks(
        settings?.project_doc_fallback_filenames,
        path,
        'no fallback filenames',
        report,
      ) ?? [],
    ...(record(settings?.projects) && { projects: settings.projects }),
    configPath: path,
  }
}

export function codexProjectFallbacks(
  discovery: CodexDiscovery,
  walk: readonly string[],
  report: SettingsReporter,
): readonly string[] {
  const { projects, configPath } = discovery

  if (!projects) return discovery.fallbacks

  let fallbacks = discovery.fallbacks

  for (const directory of trustedCodexConfigDirectories(projects, walk)) {
    const path = join(directory, '.codex', 'config.toml')

    if (path === configPath) continue

    const previous = fallbacks.length
      ? 'the earlier fallback filenames'
      : 'no fallback filenames'

    const settings = readSettings(
      path,
      Bun.TOML.parse,
      `Atlas uses ${previous}.`,
      report,
    )

    fallbacks =
      codexFallbacks(
        settings?.project_doc_fallback_filenames,
        path,
        previous,
        report,
      ) ?? fallbacks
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
