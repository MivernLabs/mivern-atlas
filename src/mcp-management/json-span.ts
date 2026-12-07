type Span = { readonly start: number; readonly end: number }

// JSON.parse validates the input first. Match its last-key-wins behavior so
// the span belongs to the value Atlas compared with the install record.
export function jsonPropertySpan(
  json: string,
  objectStart: number,
  name: string,
): Span | undefined {
  if (json[objectStart] !== '{') return

  let span: Span | undefined
  let key = skipWhitespace(json, objectStart + 1)

  while (json[key] === '"') {
    const keyEnd = stringEnd(json, key)

    if (keyEnd === undefined) return

    const colon = skipWhitespace(json, keyEnd)

    if (json[colon] !== ':') return

    const start = skipWhitespace(json, colon + 1)
    const end = valueEnd(json, start)

    if (end === undefined || end <= start) return
    if (JSON.parse(json.slice(key, keyEnd)) === name) span = { start, end }

    const separator = skipWhitespace(json, end)

    if (json[separator] === '}') return span
    if (json[separator] !== ',') return

    key = skipWhitespace(json, separator + 1)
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

function skipWhitespace(json: string, start: number): number {
  let index = start

  while (whitespace(json[index])) index++

  return index
}

function whitespace(char: string | undefined): boolean {
  return char === ' ' || char === '\t' || char === '\r' || char === '\n'
}

function endsPrimitive(char: string | undefined): boolean {
  return char === ',' || char === '}' || char === ']' || whitespace(char)
}
