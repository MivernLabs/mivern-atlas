import { isDeepStrictEqual } from 'node:util'
import { type HostEntries } from './driver.ts'
import { firstDuplicateEntryMember } from './json-duplicates.ts'
import { type JsonSplice, utf8ByteRange } from './json-edit.ts'
import { type JsonFormat } from './json-file.ts'
import {
  jsonObjectProperties,
  jsonRootObjectStart,
  type JsonProperty,
} from './json-scan.ts'

export type EditedJson =
  | {
      readonly kind: 'add'
      readonly containerStart: number
      readonly containerClose: number
      readonly splices: readonly JsonSplice[]
      readonly key: string
      readonly insertedValue: HostEntries
    }
  | {
      readonly kind: 'replace'
      readonly start: number
      readonly end: number
    }
  | {
      readonly kind: 'remove'
      readonly containerStart: number
      readonly containerClose: number
      readonly soleProperty: boolean
      readonly target: JsonProperty
      readonly splices: readonly JsonSplice[]
    }

export function validEditedRegion({
  before,
  text,
  next,
  edited,
  expectedEntry,
  format,
  decode,
  parse,
}: {
  readonly before: Buffer
  readonly text: string
  readonly next: Buffer
  readonly edited: EditedJson
  readonly expectedEntry: HostEntries | undefined
  readonly format: JsonFormat
  readonly decode: (bytes: Buffer) => string
  readonly parse: (text: string, format: JsonFormat) => unknown
}): boolean {
  if (edited.kind === 'replace') {
    if (expectedEntry === undefined) return false

    const range = utf8ByteRange(text, edited.start, edited.end)
    const suffixLength = before.length - range.end

    const replaced = decode(
      next.subarray(range.start, next.length - suffixLength),
    )

    const replacedStart = jsonRootObjectStart(replaced)

    if (
      replacedStart !== undefined &&
      firstDuplicateEntryMember(replaced, replacedStart) !== undefined
    )
      return false

    return isDeepStrictEqual(parse(replaced, format), expectedEntry)
  }

  if (edited.kind === 'add') return validAddSplices(edited, parse)

  return validRemoveSplices(text, edited)
}

function validAddSplices(
  {
    containerStart,
    containerClose,
    splices,
    key,
    insertedValue,
  }: Extract<EditedJson, { kind: 'add' }>,
  parse: (text: string, format: JsonFormat) => unknown,
): boolean {
  if (splices.length < 1 || splices.length > 2) return false

  let previousStart = containerStart

  for (const { start, end } of splices) {
    if (start !== end || start <= previousStart || start > containerClose)
      return false

    previousStart = start
  }

  let body: string

  if (splices.length === 2) {
    if (splices[0]?.replacement !== ',') return false

    body = splices[1]?.replacement ?? ''
  } else {
    const raw = splices[0]?.replacement ?? ''
    body = raw.trimStart().startsWith(',') ? raw.replace(/^\s*,/, '') : raw
  }

  const wrapped = `{${body}}`
  const object = jsonObjectProperties(wrapped, 0)

  if (
    object === undefined ||
    object.properties.length !== 1 ||
    object.properties[0]?.name !== key ||
    wrapped.slice(object.close + 1).trim() !== ''
  )
    return false

  return isDeepStrictEqual(parse(wrapped, 'JSON'), { [key]: insertedValue })
}

function validRemoveSplices(
  text: string,
  {
    containerStart,
    containerClose,
    soleProperty,
    target,
    splices,
  }: Extract<EditedJson, { kind: 'remove' }>,
): boolean {
  if (splices.length < 1 || splices.length > 2) return false

  let propertySplice: JsonSplice | undefined
  let cursor = containerStart

  for (const splice of splices) {
    if (
      splice.replacement !== '' ||
      splice.start <= cursor ||
      splice.end < splice.start ||
      splice.end > containerClose
    )
      return false

    cursor = splice.end

    if (splice.start <= target.keyStart && splice.end >= target.valueEnd) {
      if (propertySplice !== undefined) return false

      propertySplice = splice
      continue
    }

    if (
      target.commaBefore === undefined ||
      splice.start !== target.commaBefore ||
      splice.end !== target.commaBefore + 1
    )
      return false
  }

  if (propertySplice === undefined) return false

  const prefix = text.slice(propertySplice.start, target.keyStart)

  const validPrefix = soleProperty
    ? /^[ \t\r\n]*$/.test(prefix)
    : /^[ \t]*$/.test(prefix) ||
      (target.commaBefore !== undefined &&
        propertySplice.start === target.commaBefore &&
        /^[ \t]*$/.test(text.slice(target.commaBefore + 1, target.keyStart)))

  if (!validPrefix) return false

  return validRemoveSuffix(text, target, propertySplice.end, soleProperty)
}

function validRemoveSuffix(
  text: string,
  target: JsonProperty,
  end: number,
  soleProperty: boolean,
): boolean {
  if (soleProperty && /^[ \t\r\n]*$/.test(text.slice(target.valueEnd, end)))
    return true

  let index = target.valueEnd

  if (target.commaAfter !== undefined && target.commaAfter < end) {
    if (!onlyTrivia(text, index, target.commaAfter, true)) return false

    index = target.commaAfter + 1
  }

  index = skipSameLineComments(text, index, end)

  if (index < end && text[index] === '\r' && text[index + 1] === '\n')
    index += 2
  else if (index < end && (text[index] === '\n' || text[index] === '\r'))
    index += 1

  return index === end
}

function skipSameLineComments(
  text: string,
  start: number,
  end: number,
): number {
  let index = start

  while (index < end && (text[index] === ' ' || text[index] === '\t')) index++

  while (index < end && text[index] === '/') {
    if (text[index + 1] === '/') {
      index += 2

      while (index < end && text[index] !== '\n' && text[index] !== '\r')
        index++

      break
    }

    if (text[index + 1] === '*') {
      const close = text.indexOf('*/', index + 2)

      if (close === -1 || close + 2 > end) return -1

      const body = text.slice(index + 2, close)

      if (body.includes('\n') || body.includes('\r')) return -1

      index = close + 2

      while (index < end && (text[index] === ' ' || text[index] === '\t'))
        index++

      continue
    }

    return -1
  }

  return index
}

function onlyTrivia(
  text: string,
  start: number,
  end: number,
  allowNewlines: boolean,
): boolean {
  let index = start

  while (index < end) {
    const ch = text[index]

    if (
      ch === ' ' ||
      ch === '\t' ||
      (allowNewlines && (ch === '\r' || ch === '\n'))
    ) {
      index++
      continue
    }

    if (ch === '/' && text[index + 1] === '/') {
      index += 2

      while (index < end && text[index] !== '\n' && text[index] !== '\r')
        index++

      continue
    }

    if (ch === '/' && text[index + 1] === '*') {
      const close = text.indexOf('*/', index + 2)

      if (close === -1 || close + 2 > end) return false

      index = close + 2
      continue
    }

    return false
  }

  return true
}
