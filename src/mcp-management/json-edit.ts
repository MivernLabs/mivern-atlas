import { jsonObjectProperties, type JsonProperty } from './json-scan.ts'

export type JsonSplice = {
  readonly start: number
  readonly end: number
  readonly replacement: string
}

export function insertPropertySplices(
  text: string,
  objectStart: number,
  key: string,
  value: unknown,
  eol: string,
  fallbackIndent: string,
  fallbackCloseIndent: string,
): readonly JsonSplice[] | undefined {
  const object = jsonObjectProperties(text, objectStart)

  if (object === undefined) return

  const closeIndent = lineIndent(text, object.close)
  const objectIndent = closeIndent ?? fallbackCloseIndent
  const last = object.properties.at(-1)

  const entryIndent =
    (last === undefined ? undefined : lineIndent(text, last.keyStart)) ??
    fallbackIndent

  const formatted =
    JSON.stringify(key) +
    ': ' +
    JSON.stringify(value, null, 2).replaceAll('\n', eol + entryIndent)

  if (last === undefined) {
    if (closeIndent !== undefined) {
      const insertAt = object.close - closeIndent.length

      return [
        {
          start: insertAt,
          end: insertAt,
          replacement: entryIndent + formatted + eol,
        },
      ]
    }

    return [
      {
        start: object.close,
        end: object.close,
        replacement: eol + entryIndent + formatted + eol + objectIndent,
      },
    ]
  }

  if (closeIndent !== undefined) {
    const insertAt = object.close - closeIndent.length

    return [
      { start: last.valueEnd, end: last.valueEnd, replacement: ',' },
      {
        start: insertAt,
        end: insertAt,
        replacement: entryIndent + formatted + eol,
      },
    ]
  }

  if (last.valueEnd === object.close) {
    return [
      {
        start: object.close,
        end: object.close,
        replacement: ',' + eol + entryIndent + formatted + eol + objectIndent,
      },
    ]
  }

  return [
    { start: last.valueEnd, end: last.valueEnd, replacement: ',' },
    {
      start: object.close,
      end: object.close,
      replacement: eol + entryIndent + formatted + eol + objectIndent,
    },
  ]
}

export function removePropertySplices(
  text: string,
  objectStart: number,
  objectClose: number,
  property: JsonProperty,
): readonly JsonSplice[] {
  const indent = lineIndent(text, property.keyStart)

  const lineStart =
    indent === undefined ? property.keyStart : property.keyStart - indent.length

  if (property.commaAfter !== undefined) {
    const afterComma = property.commaAfter + 1
    const lineEnd = trailingSameLineEnd(text, afterComma)

    if (indent !== undefined && lineEnd !== undefined)
      return [{ start: lineStart, end: lineEnd, replacement: '' }]

    return [
      {
        start: property.keyStart,
        end: trailingSameLineCommentEnd(text, afterComma),
        replacement: '',
      },
    ]
  }

  if (property.commaBefore !== undefined) {
    if (
      onlyHorizontalSpaces(
        text.slice(property.commaBefore + 1, property.keyStart),
      )
    ) {
      return [
        {
          start: property.commaBefore,
          end: trailingSameLineCommentEnd(text, property.valueEnd),
          replacement: '',
        },
      ]
    }

    const lineEnd = trailingSameLineEnd(text, property.valueEnd)

    return [
      {
        start: property.commaBefore,
        end: property.commaBefore + 1,
        replacement: '',
      },
      {
        start: lineStart,
        end:
          indent !== undefined && lineEnd !== undefined
            ? lineEnd
            : trailingSameLineCommentEnd(text, property.valueEnd),
        replacement: '',
      },
    ]
  }

  if (
    onlyWhitespace(text.slice(objectStart + 1, property.keyStart)) &&
    onlyWhitespace(text.slice(property.valueEnd, objectClose))
  )
    return [{ start: objectStart + 1, end: objectClose, replacement: '' }]

  const lineEnd = trailingSameLineEnd(text, property.valueEnd)

  return [
    {
      start: lineStart,
      end:
        indent !== undefined && lineEnd !== undefined
          ? lineEnd
          : trailingSameLineCommentEnd(text, property.valueEnd),
      replacement: '',
    },
  ]
}

export function utf8ByteRange(
  text: string,
  start: number,
  end: number,
): { readonly start: number; readonly end: number } {
  const byteStart = Buffer.byteLength(text.slice(0, start))

  return {
    start: byteStart,
    end: byteStart + Buffer.byteLength(text.slice(start, end)),
  }
}

export function applyByteSplices(
  before: Buffer,
  text: string,
  splices: readonly JsonSplice[],
): Buffer {
  const parts: Buffer[] = []
  let byteCursor = 0

  for (const { start, end, replacement } of splices) {
    const range = utf8ByteRange(text, start, end)

    parts.push(before.subarray(byteCursor, range.start))

    if (replacement.length > 0) parts.push(Buffer.from(replacement, 'utf8'))

    byteCursor = range.end
  }

  parts.push(before.subarray(byteCursor))

  return Buffer.concat(parts)
}

export function lineIndent(text: string, pos: number): string | undefined {
  let start = pos

  while (start > 0 && text[start - 1] !== '\n' && text[start - 1] !== '\r')
    start--

  const prefix = text.slice(start, pos)

  return onlyHorizontalSpaces(prefix) ? prefix : undefined
}

function trailingSameLineEnd(text: string, pos: number): number | undefined {
  const index = trailingSameLineCommentEnd(text, pos)

  if (text[index] === '\r' && text[index + 1] === '\n') return index + 2
  if (text[index] === '\n' || text[index] === '\r') return index + 1
}

function trailingSameLineCommentEnd(text: string, pos: number): number {
  let index = skipHorizontalSpaces(text, pos)

  while (index < text.length && text[index] === '/') {
    if (text[index + 1] === '/') {
      index += 2

      while (
        index < text.length &&
        text[index] !== '\n' &&
        text[index] !== '\r'
      )
        index++

      break
    }

    if (text[index + 1] === '*') {
      const close = text.indexOf('*/', index + 2)

      if (close === -1) break

      const body = text.slice(index + 2, close)

      if (body.includes('\n') || body.includes('\r')) break

      index = skipHorizontalSpaces(text, close + 2)
      continue
    }

    break
  }

  // Only consume trailing comments when nothing else follows on the line.
  if (index === text.length || text[index] === '\n' || text[index] === '\r')
    return index

  return pos
}

function skipHorizontalSpaces(text: string, pos: number): number {
  let index = pos

  while (text[index] === ' ' || text[index] === '\t') index++

  return index
}

function onlyHorizontalSpaces(text: string): boolean {
  return /^[ \t]*$/.test(text)
}

function onlyWhitespace(text: string): boolean {
  return /^[ \t\r\n]*$/.test(text)
}
