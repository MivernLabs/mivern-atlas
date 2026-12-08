import { portablePath } from '../files/index.ts'
import {
  jsonObjectProperties,
  jsonRootObjectStart,
  type JsonProperty,
} from './json-scan.ts'

export type JsonAmbiguity = {
  readonly text: string
  readonly table: readonly string[]
  readonly rootCounts: ReadonlyMap<string, number>
  readonly serverCounts: ReadonlyMap<string, number>
  readonly repeatedMcpServers: boolean
  readonly duplicateServers: ReadonlySet<string>
  readonly serverStarts: ReadonlyMap<string, number>
}

export function repeatedMcpServersMessage(
  file: string,
  table: readonly string[] = ['mcpServers'],
): string {
  const key =
    table.length === 1
      ? `root key "${table[0]}"`
      : `table path "${table.join('.')}"`

  return `The ${key} appears more than once in ${portablePath(file)}. Remove the duplicate key before rerunning Atlas.`
}

export function duplicateServerMessage(
  file: string,
  name: string,
  table: readonly string[] = ['mcpServers'],
): string {
  return `Server "${name}" appears more than once in ${table.join('.')} in ${portablePath(file)}. Remove the duplicate entry before rerunning Atlas.`
}

export function duplicateMemberMessage(
  file: string,
  server: string,
  member: string,
): string {
  return `Member "${member}" appears more than once in entry "${server}" in ${portablePath(file)}. Remove the duplicate field before rerunning Atlas.`
}

export function inspectJsonAmbiguity(
  text: string,
  table: readonly string[] = ['mcpServers'],
): JsonAmbiguity {
  const rootStart = jsonRootObjectStart(text)

  const root =
    rootStart === undefined ? undefined : jsonObjectProperties(text, rootStart)

  const rootCounts = new Map<string, number>()
  const serverCounts = new Map<string, number>()
  const serverStarts = new Map<string, number>()
  const duplicateServers = new Set<string>()
  let repeatedMcpServers = false

  for (const { name } of root?.properties ?? [])
    rootCounts.set(name, (rootCounts.get(name) ?? 0) + 1)

  let objects = root === undefined ? [] : [root]

  for (const key of table) {
    const properties = objects.flatMap(({ properties }) =>
      properties.filter((property) => property.name === key),
    )

    if (properties.length > 1) repeatedMcpServers = true

    objects = properties.flatMap(({ valueStart }) => {
      const object = jsonObjectProperties(text, valueStart)

      return object === undefined ? [] : [object]
    })
  }

  for (const { properties } of objects) {
    for (const server of properties) {
      serverCounts.set(server.name, (serverCounts.get(server.name) ?? 0) + 1)
      serverStarts.set(server.name, server.valueStart)
    }
  }

  for (const [name, count] of serverCounts) {
    if (count <= 1) continue

    duplicateServers.add(name)
    serverStarts.delete(name)
  }

  return {
    text,
    table,
    rootCounts,
    serverCounts,
    repeatedMcpServers,
    duplicateServers,
    serverStarts,
  }
}

export function entryAmbiguityMessage(
  ambiguity: JsonAmbiguity,
  file: string,
  name: string,
): string | undefined {
  if (ambiguity.repeatedMcpServers)
    return repeatedMcpServersMessage(file, ambiguity.table)
  if (ambiguity.duplicateServers.has(name))
    return duplicateServerMessage(file, name, ambiguity.table)

  const start = ambiguity.serverStarts.get(name)

  if (start === undefined) return

  const member = firstDuplicateEntryMember(ambiguity.text, start)

  if (member !== undefined) return duplicateMemberMessage(file, name, member)
}

export function firstDuplicateKey(
  properties: readonly JsonProperty[],
): string | undefined {
  const seen = new Set<string>()

  for (const { name } of properties) {
    if (seen.has(name)) return name

    seen.add(name)
  }
}

// Scan only the entry's own members and one nested object level (such as env)
// so deeply nested values in an entry cannot overflow the call stack.
export function firstDuplicateEntryMember(
  text: string,
  objectStart: number,
): string | undefined {
  const entry = jsonObjectProperties(text, objectStart)

  if (entry === undefined) return

  const repeated = firstDuplicateKey(entry.properties)

  if (repeated !== undefined) return repeated

  for (const property of entry.properties) {
    if (text[property.valueStart] !== '{') continue

    const nested = jsonObjectProperties(text, property.valueStart)

    if (nested === undefined) continue

    const child = firstDuplicateKey(nested.properties)

    if (child !== undefined) return `${property.name}.${child}`
  }
}

type JsonPathPart = string | number

type Container =
  | {
      readonly kind: 'object'
      readonly path: JsonPathPart | undefined
      readonly keys: Set<string>
      key: string | undefined
    }
  | {
      readonly kind: 'array'
      readonly path: JsonPathPart | undefined
      index: number
    }

// The CLI drivers have already parsed this as strict JSON. Scan its tokens once
// without recursion so duplicates in arrays and deep objects are also visible.
export function firstDuplicateJsonPath(text: string): string | undefined {
  const stack: Container[] = []
  const tokens = /"(?:[^"\\]|\\[\s\S])*"|[{}\[\]]|[^{}\[\]",:\s]+/g

  for (const [token] of text.matchAll(tokens)) {
    if (token === '}' || token === ']') {
      stack.pop()
      continue
    }

    const parent = stack.at(-1)

    if (parent?.kind === 'object' && parent.key === undefined) {
      const key = JSON.parse(token) as string

      if (parent.keys.has(key)) {
        const path = stack.flatMap(({ path }) =>
          path === undefined ? [] : [path],
        )

        return '$' + [...path, key].map(jsonPathPart).join('')
      }

      parent.keys.add(key)
      parent.key = key
      continue
    }

    const path = parent?.kind === 'array' ? parent.index++ : parent?.key

    if (parent?.kind === 'object') parent.key = undefined

    if (token === '{')
      stack.push({ kind: 'object', path, keys: new Set(), key: undefined })
    if (token === '[') stack.push({ kind: 'array', path, index: 0 })
  }
}

function jsonPathPart(part: JsonPathPart): string {
  return typeof part === 'string' && /^[A-Za-z_$][\w$]*$/.test(part)
    ? '.' + part
    : '[' + JSON.stringify(part) + ']'
}
