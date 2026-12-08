import { portablePath } from '../files/index.ts'
import { record } from '../json/index.ts'
import { type HostEntries } from './driver.ts'
import {
  entryAmbiguityMessage,
  inspectJsonAmbiguity,
} from './json-duplicates.ts'
import {
  jsonObjectProperties,
  jsonRootObjectStart,
  lastProperty,
} from './json-scan.ts'

export const mcpServersTable = ['mcpServers'] as const

type Table = {
  readonly keys: readonly string[]
  readonly exclude?: ReadonlySet<string>
}

export const mcpServersTables: readonly Table[] = [{ keys: mcpServersTable }]

export type JsonTableSelection =
  readonly Table[] | ((doc: HostEntries) => readonly Table[])

export function readJsonTables(
  doc: HostEntries,
  text: string,
  file: string,
  select?: JsonTableSelection,
) {
  const tables =
    typeof select === 'function' ? select(doc) : (select ?? mcpServersTables)

  const reads = tables.map(({ keys, exclude }) => {
    const entries = jsonTableValue(doc, keys)

    if (entries === undefined)
      throw new Error(
        `Expected an object at ${keys.join('.')} in ${portablePath(file)}.`,
      )

    return {
      keys,
      exclude,
      entries,
      ambiguity: inspectJsonAmbiguity(text, keys),
    }
  })

  const entries = Object.fromEntries(
    reads.flatMap(({ entries, exclude }) =>
      Object.entries(entries).filter(([name]) => !exclude?.has(name)),
    ),
  )

  const contains = (table: (typeof reads)[number], name: string) =>
    !table.exclude?.has(name) && Object.hasOwn(table.entries, name)

  return {
    entries,
    ambiguous(name: string): string | undefined {
      for (const table of reads) {
        const reason = entryAmbiguityMessage(table.ambiguity, file, name)

        if (
          reason !== undefined &&
          (table.ambiguity.repeatedMcpServers || !table.exclude?.has(name))
        )
          return reason
      }

      if (reads.filter((table) => contains(table, name)).length > 1)
        return `Server "${name}" appears in both MCP tables in ${portablePath(file)}. Keep one definition before rerunning Atlas.`
    },
    table(name: string): readonly string[] {
      return (
        (reads.find((table) => contains(table, name)) ?? reads.at(-1))?.keys ??
        mcpServersTable
      )
    },
  }
}

export function jsonTableValue(
  doc: HostEntries,
  keys: readonly string[],
): HostEntries | undefined {
  for (const key of keys) {
    if (!Object.hasOwn(doc, key)) return {}

    const next = doc[key]

    if (!record(next)) return

    doc = next
  }

  return doc
}

export function locateJsonTable(text: string, keys: readonly string[]) {
  let start = jsonRootObjectStart(text)

  if (start === undefined) return

  for (const [index, key] of keys.entries()) {
    const object = jsonObjectProperties(text, start)

    if (object === undefined) return

    const property = lastProperty(object.properties, key)

    if (property === undefined)
      return { start, object, missing: keys.slice(index) }

    start = property.valueStart
  }

  const object = jsonObjectProperties(text, start)

  if (object !== undefined) return { start, object, missing: [] }
}
