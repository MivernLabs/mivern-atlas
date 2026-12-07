import { portablePath } from '../files/index.ts'
import {
  jsonObjectProperties,
  jsonRootObjectStart,
  type JsonProperty,
} from './json-scan.ts'

export type JsonAmbiguity = {
  readonly repeatedMcpServers: boolean
  readonly duplicateServers: ReadonlySet<string>
  readonly duplicateMembers: ReadonlyMap<string, string>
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
      repeatedMcpServers: false,
      duplicateServers: new Set(),
      duplicateMembers: new Map(),
    }
  }

  let mcpServersCount = 0
  const serverCounts = new Map<string, number>()
  const duplicateMembers = new Map<string, string>()

  for (const property of rootObj.properties) {
    if (property.name !== 'mcpServers') continue

    mcpServersCount++
    const serversObj = jsonObjectProperties(text, property.valueStart)

    if (serversObj === undefined) continue

    for (const server of serversObj.properties) {
      serverCounts.set(server.name, (serverCounts.get(server.name) ?? 0) + 1)

      const repeatedMember = firstDuplicateMember(text, server.valueStart)

      if (repeatedMember !== undefined)
        duplicateMembers.set(server.name, repeatedMember)
    }
  }

  const duplicateServers = new Set<string>()

  for (const [name, count] of serverCounts) {
    if (count > 1) duplicateServers.add(name)
  }

  return {
    repeatedMcpServers: mcpServersCount > 1,
    duplicateServers,
    duplicateMembers,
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

  const member = ambiguity.duplicateMembers.get(name)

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

function firstDuplicateMember(
  text: string,
  objectStart: number,
  prefix = '',
): string | undefined {
  const object = jsonObjectProperties(text, objectStart)

  if (object === undefined) return

  const repeated = firstDuplicateKey(object.properties)

  if (repeated !== undefined) return prefix ? `${prefix}.${repeated}` : repeated

  for (const property of object.properties) {
    if (text[property.valueStart] !== '{') continue

    const nested = firstDuplicateMember(
      text,
      property.valueStart,
      prefix ? `${prefix}.${property.name}` : property.name,
    )

    if (nested !== undefined) return nested
  }
}
