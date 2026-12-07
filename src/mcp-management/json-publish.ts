import { decodeStateText, replaceFile, writePath } from '../files/index.ts'
import { record } from '../json/index.ts'
import { entryChangedDuringSync, type HostEntries } from './driver.ts'
import { entryHash } from './installs.ts'
import {
  entryAmbiguityMessage,
  inspectJsonAmbiguity,
} from './json-duplicates.ts'
import { type JsonFormat, readStandaloneBytes } from './json-file.ts'
import {
  type EditedJson,
  parseJsonConfig,
  verifyEditedJson,
} from './json-verify.ts'

export { parseJsonConfig, type EditedJson }

export type JsonLocation = {
  readonly base: string
  readonly user: boolean
  readonly file: string
  readonly signal: AbortSignal
  readonly format?: JsonFormat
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

  if (rejectDuplicates) {
    const ambiguity = entryAmbiguityMessage(
      inspectJsonAmbiguity(text),
      file,
      name,
    )

    if (ambiguity !== undefined) throw new Error(ambiguity)
  }

  if (
    !record(doc) ||
    !record(doc.mcpServers) ||
    !Object.hasOwn(doc.mcpServers, name) ||
    entryHash(doc.mcpServers[name]) !== installedSha256
  )
    throw entryChangedDuringSync()

  return { path, before, text, doc, servers: doc.mcpServers }
}

export function verifyAndPublishJson({
  path,
  before,
  text,
  next,
  edited,
  doc,
  servers,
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
    name,
    expectedEntry,
    format,
    rejectDuplicates,
  })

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
