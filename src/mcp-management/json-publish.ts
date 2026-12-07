import { decodeStateText, replaceFile, writePath } from '../files/index.ts'
import { record } from '../json/index.ts'
import { entryChangedDuringSync, type HostEntries } from './driver.ts'
import { entryHash } from './installs.ts'
import { type JsonFormat, readStandaloneBytes } from './json-file.ts'
import {
  type EditedJson,
  parseJsonConfig,
  verifyEditedJson,
} from './json-verify.ts'

import {
  type JsonTableSelection,
  jsonTableValue,
  readJsonTables,
} from './json-tables.ts'

export { parseJsonConfig, type EditedJson }

export type JsonLocation = {
  readonly base: string
  readonly user: boolean
  readonly file: string
  readonly signal: AbortSignal
  readonly format?: JsonFormat
  readonly tables?: JsonTableSelection | undefined
}

export function readOwnedJsonConfig({
  base,
  user,
  file,
  name,
  installedSha256,
  signal,
  format,
  rejectDuplicates,
  tables,
}: JsonLocation & {
  readonly name: string
  readonly installedSha256: string
  readonly format: JsonFormat
  readonly rejectDuplicates: boolean
}) {
  signal.throwIfAborted()

  const path = writePath(base, file, user)
  const before = readStandaloneBytes(path, file)

  if (before === undefined) throw entryChangedDuringSync()

  const text = decodeStateText(before, path, entryChangedDuringSync)
  const doc = parseJsonConfig(text, format)

  if (!record(doc)) throw entryChangedDuringSync()

  const layout = readJsonTables(doc, text, file, tables)

  if (rejectDuplicates) {
    const ambiguity = layout.ambiguous(name)

    if (ambiguity !== undefined) throw new Error(ambiguity)
  }

  const table = layout.table(name)
  const servers = jsonTableValue(doc, table)

  if (
    servers === undefined ||
    !Object.hasOwn(servers, name) ||
    entryHash(servers[name]) !== installedSha256
  )
    throw entryChangedDuringSync()

  return { path, before, text, doc, servers, table }
}

export function verifyAndPublishJson({
  path,
  before,
  text,
  next,
  edited,
  doc,
  servers,
  table,
  name,
  expectedEntry,
  format,
  rejectDuplicates = true,
  signal,
}: {
  readonly path: string
  readonly before: Buffer
  readonly text: string
  readonly next: Buffer
  readonly edited: EditedJson
  readonly doc: Readonly<Record<string, unknown>>
  readonly servers: Readonly<Record<string, unknown>>
  readonly table: readonly string[]
  readonly name: string
  readonly expectedEntry: HostEntries | undefined
  readonly format: JsonFormat
  readonly rejectDuplicates?: boolean
  readonly signal: AbortSignal
}): void {
  verifyEditedJson({
    before,
    text,
    next,
    edited,
    doc,
    servers,
    table,
    name,
    expectedEntry,
    format,
    rejectDuplicates,
  })

  publishOverSameBytes({ path, before, next, signal })
}

// Replaces the file only while it still holds the bytes Atlas read.
export function publishOverSameBytes({
  path,
  before,
  next,
  signal,
}: {
  readonly path: string
  readonly before: Buffer
  readonly next: Buffer | string
  readonly signal: AbortSignal
}): void {
  replaceFile(path, next, () => {
    signal.throwIfAborted()

    if (!sameStandaloneBytes(path, before)) throw entryChangedDuringSync()
  })
}

function sameStandaloneBytes(path: string, before: Buffer): boolean {
  try {
    return readStandaloneBytes(path)?.equals(before) ?? false
  } catch {
    return false
  }
}
