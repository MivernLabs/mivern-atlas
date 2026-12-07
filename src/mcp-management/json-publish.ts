import { isDeepStrictEqual } from 'node:util'
import { decodeStateText, replaceFile, writePath } from '../files/index.ts'
import { record } from '../json/index.ts'
import { entryChangedDuringSync, type HostEntries } from './driver.ts'
import { entryHash } from './installs.ts'
import {
  entryAmbiguityMessage,
  inspectJsonAmbiguity,
} from './json-duplicates.ts'
import { type JsonSplice } from './json-edit.ts'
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

export type EditedRegion =
  | { readonly kind: 'splices'; readonly splices: readonly JsonSplice[] }
  | { readonly kind: 'range'; readonly start: number; readonly end: number }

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
  signal,
}: {
  readonly path: string
  readonly before: Buffer
  readonly text: string
  readonly next: Buffer
  readonly edited: EditedRegion
  readonly doc: Readonly<Record<string, unknown>>
  readonly servers: Readonly<Record<string, unknown>>
  readonly name: string
  readonly expectedEntry: HostEntries | undefined
  readonly format: JsonFormat
  readonly signal: AbortSignal
}): void {
  const unchanged =
    edited.kind === 'splices'
      ? sameBytesOutsideSplices(before, text, next, edited.splices)
      : sameBytesOutsideRange(before, text, next, edited.start, edited.end)

  if (!unchanged) throw entryChangedDuringSync()

  const parsed = parseJsonConfig(next.toString('utf8'), format)

  const expectedRootKeys =
    expectedEntry === undefined
      ? new Set(Object.keys(doc))
      : new Set([...Object.keys(doc), 'mcpServers'])

  const expectedServerKeys =
    expectedEntry === undefined
      ? new Set(Object.keys(servers).filter((key) => key !== name))
      : new Set([...Object.keys(servers), name])

  if (
    !record(parsed) ||
    !sameKeySet(parsed, expectedRootKeys) ||
    !record(parsed.mcpServers) ||
    !sameKeySet(parsed.mcpServers, expectedServerKeys)
  )
    throw entryChangedDuringSync()

  if (expectedEntry === undefined) {
    if (Object.hasOwn(parsed.mcpServers, name)) throw entryChangedDuringSync()
  } else if (
    !Object.hasOwn(parsed.mcpServers, name) ||
    !isDeepStrictEqual(parsed.mcpServers[name], expectedEntry)
  ) {
    throw entryChangedDuringSync()
  }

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

function sameKeySet(
  actual: Readonly<Record<string, unknown>>,
  expected: ReadonlySet<string>,
): boolean {
  const keys = Object.keys(actual)

  return keys.length === expected.size && keys.every((key) => expected.has(key))
}

function sameBytesOutsideRange(
  before: Buffer,
  text: string,
  next: Buffer,
  start: number,
  end: number,
): boolean {
  if (start < 0 || end < start || end > text.length) return false

  const byteStart = Buffer.byteLength(text.slice(0, start))
  const byteEnd = byteStart + Buffer.byteLength(text.slice(start, end))
  const suffixLength = before.length - byteEnd

  return (
    suffixLength >= 0 &&
    next.length >= byteStart + suffixLength &&
    before.subarray(0, byteStart).equals(next.subarray(0, byteStart)) &&
    before.subarray(byteEnd).equals(next.subarray(next.length - suffixLength))
  )
}

function sameBytesOutsideSplices(
  before: Buffer,
  text: string,
  next: Buffer,
  splices: readonly JsonSplice[],
): boolean {
  let beforeByte = 0
  let nextByte = 0

  for (const { start, end, replacement } of splices) {
    if (start < 0 || end < start || end > text.length) return false

    const spliceStart = Buffer.byteLength(text.slice(0, start))
    const spliceEnd = spliceStart + Buffer.byteLength(text.slice(start, end))
    const gap = spliceStart - beforeByte

    if (gap < 0 || nextByte + gap > next.length) return false

    if (
      !before
        .subarray(beforeByte, spliceStart)
        .equals(next.subarray(nextByte, nextByte + gap))
    )
      return false

    beforeByte = spliceEnd
    nextByte += gap + Buffer.byteLength(replacement)
  }

  return before.subarray(beforeByte).equals(next.subarray(nextByte))
}

function sameStandaloneBytes(path: string, before: Buffer): boolean {
  try {
    return readStandaloneBytes(path)?.equals(before) ?? false
  } catch {
    return false
  }
}
