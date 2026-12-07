import { decodeStateText, portablePath } from '../files/index.ts'
import { readStandaloneBytes } from './json-file.ts'
import { jsonObjectProperties, jsonRootObjectStart } from './json-scan.ts'

export function duplicateServerNamesFromFile(
  file: string,
): ReadonlySet<string> {
  const bytes = readStandaloneBytes(file)

  if (bytes === undefined) return new Set()

  const text = decodeStateText(bytes, file)

  return duplicateServerNames(text)
}

export function duplicateServerMessage(file: string, name: string): string {
  return `Server "${name}" appears more than once in mcpServers in ${portablePath(file)}. Remove the duplicate entry before rerunning Atlas.`
}

export function duplicateServerNames(text: string): ReadonlySet<string> {
  const rootStart = jsonRootObjectStart(text)

  const rootObj =
    rootStart === undefined ? undefined : jsonObjectProperties(text, rootStart)

  if (rootObj === undefined) return new Set()

  const counts = new Map<string, number>()

  for (const property of rootObj.properties) {
    if (property.name !== 'mcpServers') continue

    const serversObj = jsonObjectProperties(text, property.valueStart)

    if (serversObj === undefined) continue

    for (const server of serversObj.properties)
      counts.set(server.name, (counts.get(server.name) ?? 0) + 1)
  }

  const duplicates = new Set<string>()

  for (const [name, count] of counts) {
    if (count > 1) duplicates.add(name)
  }

  return duplicates
}
