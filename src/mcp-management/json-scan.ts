export type JsonProperty = {
  readonly name: string
  readonly keyStart: number
  readonly keyEnd: number
  readonly valueStart: number
  readonly valueEnd: number
  readonly commaBefore: number | undefined
  readonly commaAfter: number | undefined
}

export type JsonObject = {
  readonly properties: readonly JsonProperty[]
  readonly close: number
}

export function lastProperty(
  properties: readonly JsonProperty[],
  name: string,
): JsonProperty | undefined {
  for (let index = properties.length - 1; index >= 0; index--) {
    if (properties[index]?.name === name) return properties[index]
  }
}

export function hasJsonComment(json: string): boolean {
  for (let index = 0; index < json.length; index++) {
    const char = json[index]

    if (char === '"') {
      const end = stringEnd(json, index)

      if (end === undefined) return false

      index = end - 1
      continue
    }

    if (char === '/' && (json[index + 1] === '/' || json[index + 1] === '*'))
      return true
  }

  return false
}

export function sameLineCommentEnd(
  text: string,
  pos: number,
  limit = text.length,
): number {
  let index = pos

  while (index < limit && (text[index] === ' ' || text[index] === '\t')) index++

  while (index < limit && text[index] === '/') {
    if (text[index + 1] === '/') {
      index += 2

      while (index < limit && text[index] !== '\n' && text[index] !== '\r')
        index++

      break
    }

    if (text[index + 1] === '*') {
      const close = text.indexOf('*/', index + 2)

      if (close === -1 || close + 2 > limit) break

      const body = text.slice(index + 2, close)

      if (body.includes('\n') || body.includes('\r')) break

      index = close + 2

      while (index < limit && (text[index] === ' ' || text[index] === '\t'))
        index++

      continue
    }

    break
  }

  return index
}

export function jsonRootObjectStart(json: string): number | undefined {
  const start = skipTrivia(json, 0)

  if (start === undefined || json[start] !== '{') return

  return start
}

export function jsonObjectProperties(
  json: string,
  objectStart: number,
): JsonObject | undefined {
  if (json[objectStart] !== '{') return

  const properties: {
    readonly name: string
    readonly keyStart: number
    readonly keyEnd: number
    readonly valueStart: number
    readonly valueEnd: number
    readonly commaBefore: number | undefined
    commaAfter: number | undefined
  }[] = []

  let cursor = skipTrivia(json, objectStart + 1)

  if (cursor === undefined) return
  if (json[cursor] === '}') return { properties, close: cursor }

  let commaBefore: number | undefined

  while (json[cursor] === '"') {
    const keyStart = cursor
    const keyEnd = stringEnd(json, keyStart)

    if (keyEnd === undefined) return

    const colon = skipTrivia(json, keyEnd)

    if (colon === undefined || json[colon] !== ':') return

    const valueStart = skipTrivia(json, colon + 1)

    if (valueStart === undefined) return

    const end = valueEnd(json, valueStart)

    if (end === undefined || end <= valueStart) return

    const name = parseJsonString(json.slice(keyStart, keyEnd))

    if (name === undefined) return

    const property = {
      name,
      keyStart,
      keyEnd,
      valueStart,
      valueEnd: end,
      commaBefore,
      commaAfter: undefined as number | undefined,
    }

    properties.push(property)

    const separator = skipTrivia(json, end)

    if (separator === undefined) return
    if (json[separator] === '}') return { properties, close: separator }
    if (json[separator] !== ',') return

    property.commaAfter = separator
    commaBefore = separator
    cursor = skipTrivia(json, separator + 1)

    if (cursor === undefined) return
    if (json[cursor] === '}') return { properties, close: cursor }
  }
}

function parseJsonString(raw: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(raw)

    return typeof parsed === 'string' ? parsed : undefined
  } catch {
    return undefined
  }
}

function valueEnd(json: string, start: number): number | undefined {
  const first = json[start]

  if (first === '"') return stringEnd(json, start)

  if (first !== '{' && first !== '[') {
    let index = start

    while (index < json.length && !endsPrimitive(json[index])) index++

    return index
  }

  let depth = 1
  let index = start + 1

  while (index < json.length) {
    const char = json[index]

    if (char === '"') {
      const end = stringEnd(json, index)

      if (end === undefined) return

      index = end
      continue
    }

    if (char === '/') {
      const next = skipComment(json, index)

      if (next === undefined) return

      index = next
      continue
    }

    if (char === '{' || char === '[') depth++
    if (char === '}' || char === ']') depth--

    index++

    if (depth === 0) return index
  }
}

function stringEnd(json: string, start: number): number | undefined {
  for (let index = start + 1; index < json.length; index++) {
    if (json[index] === '"') return index + 1
    if (json[index] === '\\') index++
  }
}

function skipTrivia(json: string, start: number): number | undefined {
  let index = start

  while (index < json.length) {
    if (whitespace(json[index])) {
      index++
      continue
    }

    if (json[index] === '/') {
      const next = skipComment(json, index)

      if (next === undefined) return

      index = next
      continue
    }

    return index
  }

  return index
}

function skipComment(json: string, start: number): number | undefined {
  const next = json[start + 1]

  if (next === '/') {
    let index = start + 2

    while (index < json.length && json[index] !== '\n' && json[index] !== '\r')
      index++

    return index
  }

  if (next === '*') {
    const end = json.indexOf('*/', start + 2)

    return end === -1 ? undefined : end + 2
  }
}

function whitespace(char: string | undefined): boolean {
  return char === ' ' || char === '\t' || char === '\r' || char === '\n'
}

function endsPrimitive(char: string | undefined): boolean {
  return (
    char === ',' ||
    char === '}' ||
    char === ']' ||
    char === '/' ||
    whitespace(char)
  )
}
