import { portablePath } from '../files/index.ts'
import {
  jsonObjectProperties,
  jsonRootObjectStart,
  type JsonProperty,
} from './json-scan.ts'

export type JsonAmbiguity = {
  readonly text: string
  readonly rootCounts: ReadonlyMap<string, number>
  readonly serverCounts: ReadonlyMap<string, number>
  readonly repeatedMcpServers: boolean
  readonly duplicateServers: ReadonlySet<string>
  readonly serverStarts: ReadonlyMap<string, number>
}

export function repeatedMcpServersMessage(file: string): string {
  return `The root key "mcpServers" appears more than once in ${portablePath(file)}. Remove the duplicate key before rerunning Atlas.`
}

export function duplicateServerMessage(file: string, name: string): string {
  return `Server "${name}" appears more than once in mcpServers in ${portablePath(file)}. Remove the duplicate entry before rerunning Atlas.`
}

export function duplicateMemberMessage(
  file: string,
  server: string,
  member: string,
): string {
  return `Member "${member}" appears more than once in entry "${server}" in ${portablePath(file)}. Remove the duplicate field before rerunning Atlas.`
}

export function inspectJsonAmbiguity(text: string): JsonAmbiguity {
  const rootStart = jsonRootObjectStart(text)

  const rootObj =
    rootStart === undefined ? undefined : jsonObjectProperties(text, rootStart)

  if (rootObj === undefined) {
    return {
      text,
      rootCounts: new Map(),
      serverCounts: new Map(),
      repeatedMcpServers: false,
      duplicateServers: new Set(),
      serverStarts: new Map(),
    }
  }

  const rootCounts = new Map<string, number>()
  const serverCounts = new Map<string, number>()
  const serverStarts = new Map<string, number>()

  for (const property of rootObj.properties) {
    rootCounts.set(property.name, (rootCounts.get(property.name) ?? 0) + 1)

    if (property.name !== 'mcpServers') continue

    const serversObj = jsonObjectProperties(text, property.valueStart)

    if (serversObj === undefined) continue

    for (const server of serversObj.properties) {
      serverCounts.set(server.name, (serverCounts.get(server.name) ?? 0) + 1)
      serverStarts.set(server.name, server.valueStart)
    }
  }

  const duplicateServers = new Set<string>()

  for (const [name, count] of serverCounts) {
    if (count > 1) {
      duplicateServers.add(name)
      serverStarts.delete(name)
    }
  }

  return {
    text,
    rootCounts,
    serverCounts,
    repeatedMcpServers: (rootCounts.get('mcpServers') ?? 0) > 1,
    duplicateServers,
    serverStarts,
  }
}

export function entryAmbiguityMessage(
  ambiguity: JsonAmbiguity,
  file: string,
  name: string,
): string | undefined {
  if (ambiguity.repeatedMcpServers) return repeatedMcpServersMessage(file)
  if (ambiguity.duplicateServers.has(name))
    return duplicateServerMessage(file, name)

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
