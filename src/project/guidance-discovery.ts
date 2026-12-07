import { join } from 'node:path'
import { codexHome } from '../hosts/index.ts'
import { guidanceReader } from './guidance-read.ts'

type CodexDiscovery = {
  readonly markers: readonly string[] | undefined
  readonly fallbacks: readonly string[]
}

type GeminiDiscovery = {
  readonly markers: readonly string[] | undefined
  readonly files: readonly string[] | undefined
}

export function codexDiscovery(
  home: string,
  override: string | undefined,
): CodexDiscovery {
  const settings: {
    project_root_markers?: unknown
    project_doc_fallback_filenames?: unknown
  } =
    readSettings(
      join(codexHome(home, override), 'config.toml'),
      Bun.TOML.parse,
    ) ?? {}

  return {
    markers: fileNames(settings.project_root_markers),
    fallbacks: fileNames(settings.project_doc_fallback_filenames) ?? [],
  }
}

export function geminiDiscovery(
  home: string,
  workspace: string,
): GeminiDiscovery {
  const settings = '.gemini/settings.json'
  const user = geminiContext(join(home, settings))
  const project = geminiContext(join(workspace, settings), workspace)

  return {
    markers:
      fileNames(project?.memoryBoundaryMarkers) ??
      fileNames(user?.memoryBoundaryMarkers),
    files:
      geminiFileNames(project?.fileName) ?? geminiFileNames(user?.fileName),
  }
}

function geminiContext(
  path: string,
  workspace?: string,
): { memoryBoundaryMarkers?: unknown; fileName?: unknown } | undefined {
  const { context } = readSettings(path, JSON.parse, workspace) ?? {}

  return context !== null && typeof context === 'object' ? context : undefined
}

function readSettings(
  path: string,
  parse: (text: string) => unknown,
  workspace?: string,
): Record<string, unknown> | undefined {
  const read = guidanceReader((path) => path)

  const file =
    workspace === undefined
      ? read.file(path)
      : read.inheritedFile(path, workspace)

  if (!file) return undefined

  const text = read.text(file.physical)

  if (text === undefined) return undefined

  try {
    const settings = parse(text)

    if (
      settings !== null &&
      typeof settings === 'object' &&
      !Array.isArray(settings)
    ) {
      return settings as Record<string, unknown>
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }

  return undefined
}

function geminiFileNames(value: unknown): string[] | undefined {
  return fileNames(typeof value === 'string' ? [value] : value)
}

function fileNames(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || !value.every((name) => typeof name === 'string'))
    return undefined

  return value.filter(
    (name) =>
      name !== '' && name !== '.' && name !== '..' && !/[/\\:\0]/.test(name),
  )
}
