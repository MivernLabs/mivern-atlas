type Span = { readonly start: number; readonly end: number }

// JSON.parse validates the input first. Match its last-key-wins behavior so
// the span belongs to the same value Atlas compared with the install record.
export function jsonPropertySpan(
  json: string,
  objectStart: number,
  name: string,
): Span | undefined {
  const tokens = /"(?:[^"\\]|\\[\s\S])*"|[{}[\]:,]|[^\s{}[\]:,"]+/g
  tokens.lastIndex = objectStart + 1

  let span: Span | undefined

  for (
    let key = tokens.exec(json);
    key && key[0] !== '}';
    key = tokens.exec(json)
  ) {
    tokens.exec(json) // Colon between the key and value.
    const value = tokens.exec(json)

    if (value === null) break

    const start = value.index
    const end = valueEnd(json, tokens, value[0])

    if (JSON.parse(key[0]) === name) span = { start, end }
    if (tokens.exec(json)?.[0] !== ',') break
  }

  return span
}

function valueEnd(json: string, tokens: RegExp, first: string): number {
  let depth = first === '{' || first === '[' ? 1 : 0

  while (depth > 0) {
    const token = tokens.exec(json)?.[0]

    if (token === undefined) break
    if (token === '{' || token === '[') depth++
    if (token === '}' || token === ']') depth--
  }

  return tokens.lastIndex
}
