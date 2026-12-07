import { isDeepStrictEqual } from 'node:util'
import { type HostEntries } from './driver.ts'
import { type JsonSplice } from './json-edit.ts'
import { type JsonFormat } from './json-file.ts'
import {
  jsonObjectProperties,
  sameLineCommentEnd,
  type JsonProperty,
} from './json-scan.ts'

export type EditedJson =
  | {
      readonly kind: 'add'
      readonly creatingMcpServers: boolean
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
      readonly steps: readonly (readonly JsonSplice[])[]
    }
  | {
      readonly kind: 'remove'
      readonly containerStart: number
      readonly containerClose: number
      readonly soleProperty: boolean
      readonly target: JsonProperty
      readonly splices: readonly JsonSplice[]
    }

export function copySplices(
  splices: readonly JsonSplice[],
): readonly JsonSplice[] {
  return splices.map(({ start, end, replacement }) => ({
    start,
    end,
    replacement,
  }))
}

export function validEditedRegion({
  text,
  edited,
  parse,
}: {
  readonly text: string
  readonly edited: EditedJson
  readonly parse: (text: string, format: JsonFormat) => unknown
}): boolean {
  if (edited.kind === 'replace') return validReplaceSteps(edited)
  if (edited.kind === 'add') return validAddSplices(edited, parse)

  return validRemoveSplices(text, edited)
}

function validReplaceSteps({
  start: entryStart,
  end: entryEnd,
  steps,
}: Extract<EditedJson, { kind: 'replace' }>): boolean {
  let currentEnd = entryEnd

  for (const splices of steps) {
    let cursor = entryStart
    let delta = 0

    for (const { start, end, replacement } of splices) {
      if (start < cursor || end < start || end > currentEnd) return false

      cursor = end
      delta += replacement.length - (end - start)
    }

    currentEnd += delta
  }

  return true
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
  const property = object?.properties[0]

  if (
    object === undefined ||
    object.properties.length !== 1 ||
    property?.name !== key ||
    wrapped.slice(object.close + 1).trim() !== ''
  )
    return false

  // The document parser validates whether the selected host allows a trailing comma.
  const comma = property.commaAfter

  const fragment =
    comma === undefined
      ? wrapped
      : wrapped.slice(0, comma) + wrapped.slice(comma + 1)

  return isDeepStrictEqual(parse(fragment, 'strict-json'), {
    [key]: insertedValue,
  })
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
  let cursor = containerStart + 1

  for (const splice of splices) {
    if (
      splice.replacement !== '' ||
      splice.start < cursor ||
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

    if (!validSeparateCommaSplice(text, target, splice)) return false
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

function validSeparateCommaSplice(
  text: string,
  target: JsonProperty,
  splice: JsonSplice,
): boolean {
  if (
    target.commaBefore !== undefined &&
    splice.start === target.commaBefore &&
    splice.end === target.commaBefore + 1
  )
    return true

  if (target.commaAfter === undefined) return false

  if (
    splice.start === target.commaAfter &&
    splice.end === target.commaAfter + 1
  )
    return true

  return (
    splice.start <= target.commaAfter &&
    splice.end > target.commaAfter &&
    /^[ \t]*$/.test(text.slice(splice.start, target.commaAfter)) &&
    /^[ \t]*(?:\r\n|\n|\r)?$/.test(
      text.slice(target.commaAfter + 1, splice.end),
    )
  )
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
    if (!/^[ \t]*$/.test(text.slice(index, target.commaAfter))) return false

    index = target.commaAfter + 1
  }

  index = sameLineCommentEnd(text, index, end)

  if (index < end && text[index] === '\r' && text[index + 1] === '\n')
    index += 2
  else if (index < end && (text[index] === '\n' || text[index] === '\r'))
    index += 1

  return index === end
}
