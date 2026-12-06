import { resolve } from 'node:path'
import { isProgrammingError } from '../errors/index.ts'
import {
  checkStateReadAccess,
  inside,
  pathValue,
  portablePath,
  readStateText,
  stat,
} from '../files/index.ts'
import { record } from '../json/index.ts'
import {
  type DriverContext,
  type FailedTarget,
  type HostEntries,
} from './driver.ts'
import { readJsonFile } from './json-file.ts'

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

export function readHostEntries(
  file: string,
  key: string,
  format: 'JSON' | 'JSON with comments' | 'TOML' = 'JSON',
): HostEntries {
  const label = portablePath(file)
  const entry = stat(file)

  if (entry && (!entry.isFile() || entry.nlink > 1))
    throw new Error(`Expected a standalone config file at ${label}.`)

  const config =
    format === 'TOML' ? readTomlFile(file) : readJsonFile(file, format)

  if (config === undefined) return {}

  if (record(config)) {
    if (!Object.hasOwn(config, key)) return {}

    const entries = config[key]

    if (record(entries)) return entries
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
  unsafeFields: (entry: HostEntries) => string[]
}): string | undefined {
  const affected: string[] = []

  for (const [other, entry] of Object.entries(entries)) {
    if (other === name) continue

    const fields = record(entry) ? unsafeFields(entry) : ['(entire entry)']

    if (fields.length > 0) affected.push(`"${other}" (${fields.join(', ')})`)
  }

  if (affected.length > 0)
    return `${host} could change other MCP entries. Review ${affected.join(', ')} in the host configuration before rerunning Atlas.`
}
