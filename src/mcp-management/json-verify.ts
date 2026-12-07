import { isDeepStrictEqual } from 'node:util'
import { record } from '../json/index.ts'
import { entryChangedDuringSync, type HostEntries } from './driver.ts'
import {
  entryAmbiguityMessage,
  inspectJsonAmbiguity,
} from './json-duplicates.ts'
import { type JsonSplice, utf8ByteRange } from './json-edit.ts'
import { type JsonFormat, parseJsonText } from './json-file.ts'
import { jsonRootObjectStart } from './json-scan.ts'
import { jsonTableValue, mcpServersTable } from './json-tables.ts'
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
  table = mcpServersTable,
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
  readonly table?: readonly string[]
  readonly name: string
  readonly expectedEntry: HostEntries | undefined
  readonly format: JsonFormat
  readonly rejectDuplicates: boolean
}): void {
  const nextText = decodeStrictUtf8(next)
  const steps = edited.kind === 'replace' ? edited.steps : [edited.splices]

  if (
    !matchesRebuiltSteps(before, text, next, steps) ||
    !validEditedRegion({ text, edited, parse: parseJsonConfig })
  )
    throw entryChangedDuringSync()

  const beforeAmbiguity = inspectJsonAmbiguity(text, table)
  const afterAmbiguity = inspectJsonAmbiguity(nextText, table)

  const addedRootKey =
    edited.kind === 'add' &&
    edited.creatingMcpServers &&
    edited.containerStart === jsonRootObjectStart(text)
      ? edited.key
      : undefined

  if (
    !expectedRootCounts(
      beforeAmbiguity.rootCounts,
      afterAmbiguity.rootCounts,
      addedRootKey,
    ) ||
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

  const expectedRootKeys = new Set(Object.keys(doc))

  if (addedRootKey !== undefined) expectedRootKeys.add(addedRootKey)

  const expectedServerKeys =
    expectedEntry === undefined
      ? new Set(Object.keys(servers).filter((key) => key !== name))
      : new Set([...Object.keys(servers), name])

  const actualServers = record(parsed)
    ? jsonTableValue(parsed, table)
    : undefined

  if (
    !record(parsed) ||
    !sameKeySet(parsed, expectedRootKeys) ||
    actualServers === undefined ||
    !sameKeySet(actualServers, expectedServerKeys)
  )
    throw entryChangedDuringSync()

  if (expectedEntry === undefined) {
    if (Object.hasOwn(actualServers, name)) throw entryChangedDuringSync()

    return
  }

  if (
    !Object.hasOwn(actualServers, name) ||
    !isDeepStrictEqual(actualServers[name], expectedEntry)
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
  addedRootKey: string | undefined,
): boolean {
  const keys = new Set([...before.keys(), ...after.keys()])

  for (const key of keys) {
    const expected = (before.get(key) ?? 0) + (key === addedRootKey ? 1 : 0)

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

function matchesRebuiltSteps(
  before: Buffer,
  text: string,
  next: Buffer,
  steps: readonly (readonly JsonSplice[])[],
): boolean {
  let current = before
  let currentText = text

  for (const splices of steps) {
    const rebuilt = rebuildSplices(current, currentText, splices)

    if (rebuilt === undefined) return false

    current = rebuilt
    currentText = decodeStrictUtf8(rebuilt)
  }

  return next.equals(current)
}

function rebuildSplices(
  before: Buffer,
  text: string,
  splices: readonly JsonSplice[],
): Buffer | undefined {
  const chunks: Buffer[] = []
  let cursor = 0

  for (const { start, end, replacement } of splices) {
    if (start < 0 || end < start || end > text.length) return

    const range = utf8ByteRange(text, start, end)

    if (range.start < cursor || range.end > before.length) return

    chunks.push(
      before.subarray(cursor, range.start),
      Buffer.from(replacement, 'utf8'),
    )

    cursor = range.end
  }

  chunks.push(before.subarray(cursor))

  return Buffer.concat(chunks)
}
