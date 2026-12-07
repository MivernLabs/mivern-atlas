import { isAbsolute, join, resolve } from 'node:path'
import { isProgrammingError } from '../errors/index.ts'
import {
  checkStateReadAccess,
  inside,
  pathValue,
  portablePath,
  readStateText,
  stat,
  writePath,
} from '../files/index.ts'
import { record } from '../json/index.ts'
import {
  type DriverContext,
  type FailedTarget,
  type HostEntries,
} from './driver.ts'
import {
  assertStandaloneFile,
  type JsonFormat,
  readJsonFile,
} from './json-file.ts'
import { parseYamlConfig } from './yaml/index.ts'

export function xdgConfigHome({ home, homeOverride }: DriverContext): {
  readonly directory: string
  readonly base: string
  readonly setting?: 'XDG_CONFIG_HOME'
} {
  const xdg =
    homeOverride === undefined ? process.env.XDG_CONFIG_HOME : undefined

  if (xdg === undefined || !isAbsolute(xdg))
    return { directory: join(home, '.config'), base: home }

  const base = inside(pathValue(home).resolved, pathValue(xdg).resolved)
    ? home
    : xdg

  return { directory: xdg, base, setting: 'XDG_CONFIG_HOME' }
}

export function selectConfigFile({
  base,
  user,
  candidates,
  fallback,
  host,
}: {
  readonly base: string
  readonly user: boolean
  readonly candidates: readonly string[]
  readonly fallback: string
  readonly host: string
}): string | FailedTarget {
  let file = fallback
  const existing: string[] = []

  try {
    for (const candidate of candidates) {
      file = candidate
      const path = writePath(base, candidate, user)

      if (stat(path) !== undefined) existing.push(path)
    }

    const first = existing[0]

    if (first === undefined) return writePath(base, fallback, user)
    if (existing.length === 1) return first

    return {
      kind: 'failed',
      file: first,
      reason: `${host} has multiple MCP configuration candidates (${existing.map(portablePath).join(', ')}). Consolidate the scope's configuration in one file before running Atlas.`,
    }
  } catch (error) {
    if (isProgrammingError(error) || !(error instanceof Error)) throw error

    return { kind: 'failed', file, reason: error.message }
  }
}

export function configDirectory(
  context: DriverContext,
  directory: string,
  setting?: string,
): string | FailedTarget {
  const path = resolve(context.root, directory)

  try {
    const resolved = pathValue(path).resolved
    const entry = checkStateReadAccess(resolved, 'directory')

    if (entry && !entry.isDirectory()) throw new Error('Expected a directory.')

    if (
      context.homeOverride !== undefined &&
      !inside(pathValue(context.home).resolved, resolved)
    )
      throw new Error('Expected a directory inside the selected home.')

    return resolved
  } catch (error) {
    if (isProgrammingError(error)) throw error

    return {
      kind: 'failed',
      file: path,
      reason: `Cannot use ${setting === undefined ? '' : setting + ' at '}${portablePath(path)}. Set it to a readable directory${context.homeOverride === undefined ? '' : ' inside the selected home'}.`,
    }
  }
}

type ConfigHome = {
  readonly path: string
  readonly variable?: 'APPDATA' | 'XDG_CONFIG_HOME' | undefined
}

// Zed, Devin and Goose keep user settings in the platform config folder.
// Zed uses ~/.config on macOS whatever XDG_CONFIG_HOME says. Devin and Goose
// follow it.
export function platformConfigHome(
  context: DriverContext,
  { xdgOnMac }: { readonly xdgOnMac: boolean },
): ConfigHome {
  const { home, homeOverride } = context

  if (process.platform === 'darwin' && !xdgOnMac)
    return { path: join(home, '.config') }

  if (process.platform !== 'win32') {
    const { directory, setting } = xdgConfigHome(context)

    return { path: directory, variable: setting }
  }

  const appData = process.env.APPDATA

  // With --home, Atlas ignores host folder overrides as it does for Claude
  // Code and Gemini CLI.
  if (homeOverride !== undefined || !appData || !isAbsolute(appData))
    return { path: join(home, 'AppData', 'Roaming') }

  return { path: appData, variable: 'APPDATA' }
}

export function readHostEntries(
  file: string,
  key: string,
  format: JsonFormat | 'toml' | 'yaml' = 'strict-json',
): HostEntries {
  const label = portablePath(file)
  assertStandaloneFile(file)

  const config =
    format === 'toml'
      ? readTomlFile(file)
      : format === 'yaml'
        ? readYamlFile(file)
        : readJsonFile(file, format)

  if (config === undefined) return {}

  if (record(config)) {
    if (!Object.hasOwn(config, key)) return {}

    const entries = config[key]

    if (record(entries)) return entries

    // Goose treats `extensions:` with no value as no extensions.
    if (entries === null && format === 'yaml') return {}
  }

  throw new Error(
    `Expected an object with an optional ${key} object in ${label}.`,
  )
}

function readTomlFile(file: string): unknown {
  const invalid = (cause: unknown) =>
    new Error(
      `Cannot read ${portablePath(file)}. Save it as valid TOML and rerun Atlas.`,
      { cause },
    )

  const text = readStateText(file, invalid)

  if (text === undefined) return undefined

  try {
    return Bun.TOML.parse(text)
  } catch (cause) {
    throw invalid(cause)
  }
}

function readYamlFile(file: string): unknown {
  const invalid = (cause: unknown) =>
    new Error(
      `Cannot read ${portablePath(file)}. Save it as valid YAML without repeated keys and rerun Atlas.`,
      { cause },
    )

  const text = readStateText(file, invalid)

  if (text === undefined) return undefined

  const { data } = parseYamlConfig(text, { invalid, unloadable: invalid })

  // An empty file holds no settings yet.
  return data ?? {}
}

// Host CLIs that rewrite the entire MCP table can discard unfamiliar fields.
export function otherEntryRefusal({
  entries,
  name,
  host,
  unsafeFields,
}: {
  entries: HostEntries
  name: string
  host: string
  unsafeFields: (entry: HostEntries, name: string) => readonly string[]
}): string | undefined {
  const affected: string[] = []

  for (const [other, entry] of Object.entries(entries)) {
    if (other === name) continue

    const fields = record(entry)
      ? unsafeFields(entry, other)
      : ['(entire entry)']

    if (fields.length > 0) affected.push(`"${other}" (${fields.join(', ')})`)
  }

  if (affected.length > 0)
    return `${host} could change other MCP entries. Review ${affected.join(', ')} in the host configuration before rerunning Atlas.`
}
