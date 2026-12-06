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
import { type McpServerSelection } from '../manifest/index.ts'
import { type DriverContext, type FailedTarget } from './driver.ts'

export function configDirectory(
  context: DriverContext,
  directory: string,
  setting: string,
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
      reason: `Cannot use ${setting} at ${portablePath(path)}. Set it to a readable directory${context.homeOverride === undefined ? '' : ' inside the selected home'}.`,
    }
  }
}

export function readHostEntries(
  file: string,
  key: string,
  format: 'JSON' | 'JSON with comments' | 'TOML' = 'JSON',
): Readonly<Record<string, unknown>> {
  const label = portablePath(file)
  const entry = stat(file)

  if (entry && (!entry.isFile() || entry.nlink > 1))
    throw new Error(`Expected a standalone config file at ${label}.`)

  const invalid = (cause: unknown) =>
    new Error(
      `Cannot read ${label}. Save it as valid ${format} and rerun Atlas.`,
      { cause },
    )

  const text = readStateText(file, invalid)

  if (text === undefined) return {}

  let config: unknown

  try {
    switch (format) {
      case 'JSON':
        config = JSON.parse(text) as unknown
        break
      case 'JSON with comments':
        config = JSON.parse(stripJsonComments(text)) as unknown
        break
      case 'TOML':
        config = Bun.TOML.parse(text)
    }
  } catch (cause) {
    throw invalid(cause)
  }

  if (record(config)) {
    if (!Object.hasOwn(config, key)) return {}

    const entries = config[key]

    if (record(entries)) return entries
  }

  throw new Error(
    `Expected an object with an optional ${key} object in ${label}.`,
  )
}

export function references(
  env: NonNullable<McpServerSelection['env']>,
): [string, string][] {
  return [...new Set(env)].map((key) => [key, '${' + key + '}'])
}

// Gemini accepts comments in otherwise standard JSON. Bun.JSONC drops
// constructor keys, which Atlas must retain when comparing ownership hashes.
function stripJsonComments(text: string): string {
  return text.replace(
    /"(?:[^"\\]|\\[\s\S])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    (token) => (token.startsWith('/') ? ' ' : token),
  )
}

// Some host CLIs rewrite the whole MCP table and discard fields they do not
// recognize. Block these writes before the CLI can change an unrelated entry.
export function checkOtherEntries({
  entries,
  name,
  fields,
  host,
}: {
  entries: Readonly<Record<string, unknown>>
  name: string
  fields: ReadonlySet<string>
  host: string
}): void {
  for (const [other, entry] of Object.entries(entries)) {
    if (other === name) continue

    if (!record(entry) || Object.keys(entry).some((key) => !fields.has(key)))
      throw new Error(
        `${host} rewrites the entire MCP table and could discard fields from "${other}". Review that entry in the host configuration before rerunning Atlas.`,
      )
  }
}
