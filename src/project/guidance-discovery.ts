import { isAbsolute, join, normalize, resolve } from 'node:path'
import { portablePath, stat } from '../files/index.ts'
import {
  codexHome,
  geminiSystemPaths,
  secureGeminiSystemFile,
} from '../hosts/index.ts'
import { record, stripJsonComments } from '../json/index.ts'
import { guidanceReader, type GuidanceReader } from './guidance-read.ts'

export type CodexDiscovery = {
  readonly markers: readonly string[] | undefined
  readonly fallbacks: readonly string[]
}

type GeminiDiscovery = {
  readonly markers: readonly string[] | undefined
  readonly files: readonly string[]
}

type Report = GuidanceReader['report']

export function codexDiscovery(
  home: string,
  override: string | undefined,
  report: Report,
): CodexDiscovery {
  const defaults =
    'Atlas uses .git for project_root_markers and no fallback filenames.'

  let path = join(home, '.codex', 'config.toml')

  try {
    path = join(codexHome(home, override), 'config.toml')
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

  const fallbacks = settingList(settings?.project_doc_fallback_filenames, {
    path,
    field: 'project_doc_fallback_filenames',
    fallback: 'no fallback filenames',
    report,
  })

  const safeMarkers = markers?.filter(safeRelative)

  const safeFallbacks = fallbacks?.filter(
    (name) =>
      safeRelative(name) && !name.includes('/') && name !== '.' && name !== '',
  )

  if (safeMarkers && safeMarkers.length !== markers?.length) {
    report(
      path,
      safeMarkers.length
        ? 'Atlas skips unsafe project_root_markers and uses the remaining markers.'
        : 'Atlas skips unsafe project_root_markers and uses the working directory as the root.',
    )
  }

  if (safeFallbacks && safeFallbacks.length !== fallbacks?.length) {
    report(
      path,
      safeFallbacks.length
        ? 'Atlas skips invalid project_doc_fallback_filenames and uses the remaining names.'
        : 'Atlas skips invalid project_doc_fallback_filenames and uses no fallback filenames.',
    )
  }

  return { markers: safeMarkers, fallbacks: safeFallbacks ?? [] }
}

export function geminiDiscovery(
  home: string,
  options: {
    workspace: string
    override?: string | undefined
    report: Report
  },
): GeminiDiscovery {
  const { workspace, override, report } = options

  const user =
    override === undefined && process.env.GEMINI_CLI_HOME
      ? resolve(process.env.GEMINI_CLI_HOME)
      : home

  const settings = '.gemini/settings.json'

  const { systemSettings, systemDefaults } = geminiSystemPaths(
    process.cwd(),
    process.env,
  )

  const parse = (text: string): unknown =>
    JSON.parse(stripJsonComments(text)) as unknown

  const fallback =
    'Atlas uses the other Gemini settings or the defaults GEMINI.md and .git.'

  const layers = [
    { path: systemSettings, system: true },
    { path: join(workspace, settings), boundary: workspace },
    { path: join(user, settings) },
    { path: systemDefaults, system: true },
  ]

  let files: readonly string[] | undefined
  let markers: readonly string[] | undefined

  for (const { path, boundary, system } of layers) {
    if (system && !readableSystemFile(path, fallback, report)) continue

    const config = readSettings(path, parse, fallback, report, boundary)
    const context = config?.context

    if (context === undefined) continue

    if (!record(context)) {
      report(path, `Gemini context must be an object. ${fallback}`)
      continue
    }

    const { fileName, memoryBoundaryMarkers } = context

    if (files === undefined && fileName !== undefined) {
      const names = settingList(
        typeof fileName === 'string' ? [fileName] : fileName,
        {
          path,
          field: 'context.fileName',
          fallback: 'GEMINI.md',
          report,
        },
      )
        ?.map((name) => portablePath(normalize(name.trim())))
        .filter((name) => name !== '.' && safeRelative(name))

      files = names?.length ? names : ['GEMINI.md']
    }

    if (markers === undefined && memoryBoundaryMarkers !== undefined) {
      const values = settingList(memoryBoundaryMarkers, {
        path,
        field: 'context.memoryBoundaryMarkers',
        fallback: '.git',
        report,
      })

      markers = values?.filter(
        (name) => safeRelative(name) && !name.includes('..'),
      ) ?? ['.git']
    }
  }

  return { files: files ?? ['GEMINI.md'], markers }
}

function readableSystemFile(
  path: string,
  fallback: string,
  report: Report,
): boolean {
  try {
    if (!stat(path)) return false
    if (process.platform !== 'win32' && secureGeminiSystemFile(path))
      return true
  } catch {
    // System settings are optional and can be unreadable on a shared machine.
  }

  report(path, `Atlas could not verify Gemini system settings. ${fallback}`)

  return false
}

function readSettings(
  path: string,
  parse: (text: string) => unknown,
  fallback: string,
  report: Report,
  boundary?: string,
): Record<string, unknown> | undefined {
  const read = guidanceReader((path) => path)

  try {
    const file =
      boundary === undefined
        ? read.file(path)
        : read.inheritedFile(path, boundary)

    if (file) {
      const text = read.text(file.physical)

      if (text !== undefined) {
        const config = parse(text)

        if (record(config)) return config
      }
    } else if (read.diagnostics.length === 0) return undefined
  } catch {
    // Host configuration is an optional input. Leave error details private.
  }

  report(path, `Atlas could not use the host settings file. ${fallback}`)

  return undefined
}

function settingList(
  value: unknown,
  {
    path,
    field,
    fallback,
    report,
  }: {
    path: string
    field: string
    fallback: string
    report: Report
  },
): string[] | undefined {
  if (value === undefined) return undefined
  if (Array.isArray(value) && value.every((item) => typeof item === 'string'))
    return value

  report(path, `${field} must contain strings. Atlas uses ${fallback}.`)

  return undefined
}

function safeRelative(name: string): boolean {
  return (
    !isAbsolute(name) &&
    !/[\\:\0]/.test(name) &&
    name.split('/').every((component) => component !== '..')
  )
}
