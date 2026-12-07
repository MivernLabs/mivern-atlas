import {
  createFile,
  decodeStateText,
  lineEnding,
  writePath,
} from '../files/index.ts'
import { record } from '../json/index.ts'
import { entryChangedDuringSync, type HostEntries } from './driver.ts'
import {
  applyByteSplices,
  insertPropertySplices,
  type JsonSplice,
  lineIndent,
  removePropertySplices,
} from './json-edit.ts'
import { readStandaloneBytes } from './json-file.ts'
import { replaceObjectMembers } from './json-members.ts'
import {
  type JsonLocation,
  parseJsonConfig,
  readOwnedJsonConfig,
  verifyAndPublishJson,
} from './json-publish.ts'
import { lastProperty } from './json-scan.ts'
import { jsonPropertySpan } from './json-span.ts'
import { copySplices } from './json-splice-verify.ts'
import {
  jsonTableValue,
  locateJsonTable,
  readJsonTables,
} from './json-tables.ts'

export function addJsonMcpEntry({
  base,
  user,
  file,
  name,
  value,
  signal,
  format = 'json-comments-no-trailing-commas',
  tables,
}: JsonLocation & {
  readonly name: string
  readonly value: HostEntries
}): void {
  signal.throwIfAborted()

  const path = writePath(base, file, user)
  const before = readStandaloneBytes(path, file)

  if (before === undefined) {
    const table = readJsonTables({}, '{}', file, tables).table(name)

    const doc = table.reduceRight<HostEntries>(
      (child, key) => ({ [key]: child }),
      { [name]: value },
    )

    const next = Buffer.from(JSON.stringify(doc, null, 2) + '\n', 'utf8')

    signal.throwIfAborted()

    if (!createFile(path, next)) throw entryChangedDuringSync()

    return
  }

  const text = decodeStateText(before, path, entryChangedDuringSync)
  const doc = parseJsonConfig(text, format)

  if (!record(doc)) throw entryChangedDuringSync()

  const layout = readJsonTables(doc, text, file, tables)
  const ambiguity = layout.ambiguous(name)

  if (ambiguity !== undefined) throw new Error(ambiguity)

  if (Object.hasOwn(layout.entries, name))
    throw new Error(
      'An entry appeared before Atlas could add it. Rerun Atlas to inspect it.',
    )

  const table = layout.table(name)
  const located = locateJsonTable(text, table)

  if (located === undefined) throw entryChangedDuringSync()

  const { start: containerStart, object, missing } = located
  const containerClose = object.close
  const key = missing[0] ?? name

  const insertedValue =
    missing.length === 0
      ? value
      : missing
          .slice(1)
          .reduceRight<HostEntries>((child, part) => ({ [part]: child }), {
            [name]: value,
          })

  const depth = table.length - missing.length
  const parentIndent = '  '.repeat(depth)

  const splices = insertPropertySplices(
    text,
    containerStart,
    key,
    insertedValue,
    lineEnding(text),
    parentIndent + '  ',
    parentIndent,
  )

  if (splices === undefined) throw entryChangedDuringSync()

  const servers = jsonTableValue(doc, table)

  if (servers === undefined) throw entryChangedDuringSync()

  const next = applyByteSplices(before, text, copySplices(splices))

  verifyAndPublishJson({
    path,
    before,
    text,
    next,
    edited: {
      kind: 'add',
      creatingMcpServers: missing.length > 0,
      containerStart,
      containerClose,
      splices,
      key,
      insertedValue,
    },
    doc,
    servers,
    table,
    name,
    expectedEntry: value,
    format,
    signal,
  })
}

export function replaceJsonMcpEntry(
  options: JsonLocation & {
    readonly name: string
    readonly value: HostEntries
    readonly installedSha256: string
    readonly preserveMembers?: boolean
    readonly rejectDuplicates?: boolean
  },
): void {
  const {
    file,
    name,
    value,
    signal,
    format = 'json-comments-no-trailing-commas',
    preserveMembers = true,
    rejectDuplicates = true,
  } = options

  const { path, before, text, doc, servers, table } = readOwnedJsonConfig({
    ...options,
    format,
    rejectDuplicates,
  })

  const located = locateJsonTable(text, table)
  const entry = located && jsonPropertySpan(text, located.start, name)

  if (entry === undefined || entry.end <= entry.start)
    throw entryChangedDuringSync()

  const eol = lineEnding(text)
  const oldEntry = servers[name]
  let next: Buffer
  let steps: readonly (readonly JsonSplice[])[]

  if (preserveMembers && record(oldEntry) && text[entry.start] === '{') {
    const closeIndent = lineIndent(text, entry.end - 1) ?? '    '

    const updated = replaceObjectMembers({
      bytes: before,
      text,
      objectStart: entry.start,
      oldValue: oldEntry,
      newValue: value,
      eol,
      fallbackIndent: closeIndent + '  ',
      fallbackCloseIndent: closeIndent,
      file,
      server: name,
    })

    if (updated === undefined) throw entryChangedDuringSync()

    next = updated.bytes
    steps = updated.steps
  } else {
    // Claude indents each level by two spaces. This value is two levels deep.
    const replacement = JSON.stringify(value, null, 2).replaceAll(
      '\n',
      `${eol}    `,
    )

    const splices: readonly JsonSplice[] = [
      { start: entry.start, end: entry.end, replacement },
    ]

    next = applyByteSplices(before, text, copySplices(splices))
    steps = [splices]
  }

  verifyAndPublishJson({
    path,
    before,
    text,
    next,
    edited: { kind: 'replace', start: entry.start, end: entry.end, steps },
    doc,
    servers,
    table,
    name,
    expectedEntry: value,
    format,
    rejectDuplicates,
    signal,
  })
}

export function removeJsonMcpEntry(
  options: JsonLocation & {
    readonly name: string
    readonly installedSha256: string
  },
): void {
  const { name, signal, format = 'json-comments-no-trailing-commas' } = options

  const { path, before, text, doc, servers, table } = readOwnedJsonConfig({
    ...options,
    format,
    rejectDuplicates: true,
  })

  const located = locateJsonTable(text, table)
  const target = located && lastProperty(located.object.properties, name)

  if (located === undefined || target === undefined)
    throw entryChangedDuringSync()

  const { start, object } = located
  const splices = removePropertySplices(text, start, object.close, target)

  const next = applyByteSplices(before, text, copySplices(splices))

  verifyAndPublishJson({
    path,
    before,
    text,
    next,
    edited: {
      kind: 'remove',
      containerStart: start,
      containerClose: object.close,
      soleProperty: object.properties.length === 1,
      target,
      splices,
    },
    doc,
    servers,
    table,
    name,
    expectedEntry: undefined,
    format,
    signal,
  })
}
