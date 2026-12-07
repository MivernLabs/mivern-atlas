import { isDeepStrictEqual } from 'node:util'
import { record } from '../json/index.ts'
import { entryChangedDuringSync, type HostEntries } from './driver.ts'
import {
  entryAmbiguityMessage,
  inspectJsonAmbiguity,
} from './json-duplicates.ts'
import { type JsonSplice, utf8ByteRange } from './json-edit.ts'
import { type JsonFormat, parseJsonText } from './json-file.ts'
import { type EditedJson, validEditedRegion } from './json-splice-verify.ts'

export { type EditedJson }

const strictUtf8 = new TextDecoder('utf-8', { fatal: true })

export function parseJsonConfig(text: string, format: JsonFormat): unknown {
  try {
    return parseJsonText(text, format)
  } catch (cause) {
    if (cause instanceof SyntaxError) throw entryChangedDuringSync()

    throw cause
  }
}

export function verifyEditedJson({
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
}: {
  readonly before: Buffer
  readonly text: string
  readonly next: Buffer
  readonly edited: EditedJson
  readonly doc: Readonly<Record<string, unknown>>
  readonly servers: Readonly<Record<string, unknown>>
  readonly name: string
  readonly expectedEntry: HostEntries | undefined
  readonly format: JsonFormat
  readonly rejectDuplicates: boolean
}): void {
  const nextText = decodeStrictUtf8(next)

  const bytesMatch =
    edited.kind === 'replace'
      ? sameBytesOutsideRange(before, text, next, edited.start, edited.end)
      : matchesRebuiltSplices(before, text, next, edited.splices)

  if (
    !bytesMatch ||
    !validEditedRegion({
      before,
      text,
      next,
      edited,
      expectedEntry,
      format,
      decode: decodeStrictUtf8,
      parse: parseJsonConfig,
    })
  )
    throw entryChangedDuringSync()

  const beforeAmbiguity = inspectJsonAmbiguity(text)
  const afterAmbiguity = inspectJsonAmbiguity(nextText)

  if (
    !expectedRootCounts(beforeAmbiguity.rootCounts, afterAmbiguity.rootCounts, {
      addingMcpServers: edited.kind === 'add' && edited.creatingMcpServers,
    }) ||
    !expectedServerCounts(
      beforeAmbiguity.serverCounts,
      afterAmbiguity.serverCounts,
      name,
      edited.kind,
    )
  )
    throw entryChangedDuringSync()

  if (
    rejectDuplicates &&
    entryAmbiguityMessage(afterAmbiguity, '', name) !== undefined
  )
    throw entryChangedDuringSync()

  const parsed = parseJsonConfig(nextText, format)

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

    return
  }

  if (
    !Object.hasOwn(parsed.mcpServers, name) ||
    !isDeepStrictEqual(parsed.mcpServers[name], expectedEntry)
  )
    throw entryChangedDuringSync()
}

function decodeStrictUtf8(bytes: Buffer): string {
  try {
    return strictUtf8.decode(bytes)
  } catch {
    throw entryChangedDuringSync()
  }
}

function expectedRootCounts(
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>,
  { addingMcpServers }: { readonly addingMcpServers: boolean },
): boolean {
  const keys = new Set([...before.keys(), ...after.keys()])

  for (const key of keys) {
    const expected =
      (before.get(key) ?? 0) +
      (addingMcpServers && key === 'mcpServers' ? 1 : 0)

    if ((after.get(key) ?? 0) !== expected) return false
  }

  return true
}

function expectedServerCounts(
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>,
  name: string,
  kind: EditedJson['kind'],
): boolean {
  const delta = kind === 'add' ? 1 : kind === 'remove' ? -1 : 0
  const keys = new Set([...before.keys(), ...after.keys()])

  for (const key of keys) {
    const expected = (before.get(key) ?? 0) + (key === name ? delta : 0)

    if ((after.get(key) ?? 0) !== expected) return false
  }

  return true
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

  const range = utf8ByteRange(text, start, end)
  const suffixLength = before.length - range.end

  return (
    suffixLength >= 0 &&
    next.length >= range.start + suffixLength &&
    before.subarray(0, range.start).equals(next.subarray(0, range.start)) &&
    before.subarray(range.end).equals(next.subarray(next.length - suffixLength))
  )
}

function matchesRebuiltSplices(
  before: Buffer,
  text: string,
  next: Buffer,
  splices: readonly JsonSplice[],
): boolean {
  const chunks: Buffer[] = []
  let cursor = 0

  for (const { start, end, replacement } of splices) {
    if (start < 0 || end < start || end > text.length) return false

    const range = utf8ByteRange(text, start, end)

    if (range.start < cursor || range.end > before.length) return false

    chunks.push(
      before.subarray(cursor, range.start),
      Buffer.from(replacement, 'utf8'),
    )

    cursor = range.end
  }

  chunks.push(before.subarray(cursor))

  return next.equals(Buffer.concat(chunks))
}
