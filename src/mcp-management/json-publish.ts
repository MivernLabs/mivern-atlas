import { isDeepStrictEqual } from 'node:util'
import { decodeStateText, replaceFile, writePath } from '../files/index.ts'
import { record } from '../json/index.ts'
import { entryChangedDuringSync } from './driver.ts'
import { entryHash } from './installs.ts'
import {
  entryAmbiguityMessage,
  inspectJsonAmbiguity,
} from './json-duplicates.ts'
import {
  type JsonFormat,
  parseJsonText,
  readStandaloneBytes,
} from './json-file.ts'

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
  next,
  expected,
  format,
  signal,
}: {
  readonly path: string
  readonly before: Buffer
  readonly next: Buffer
  readonly expected: Record<string, unknown>
  readonly format: JsonFormat
  readonly signal: AbortSignal
}): void {
  if (
    !isDeepStrictEqual(parseJsonConfig(next.toString('utf8'), format), expected)
  )
    throw entryChangedDuringSync()

  replaceFile(path, next, () => {
    signal.throwIfAborted()

    if (!sameStandaloneBytes(path, before)) throw entryChangedDuringSync()
  })
}

export function parseJsonConfig(text: string, format: JsonFormat): unknown {
  try {
    return parseJsonText(text, format)
  } catch (cause) {
    if (cause instanceof SyntaxError) throw entryChangedDuringSync()

    throw cause
  }
}

function sameStandaloneBytes(path: string, before: Buffer): boolean {
  try {
    return readStandaloneBytes(path)?.equals(before) ?? false
  } catch {
    return false
  }
}
