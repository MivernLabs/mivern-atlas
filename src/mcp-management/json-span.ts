import { jsonObjectProperties } from './json-scan.ts'

type Span = { readonly start: number; readonly end: number }

// JSON.parse validates the input first. Match its last-key-wins behavior so
// the span belongs to the value Atlas compared with the install record.
export function jsonPropertySpan(
  json: string,
  objectStart: number,
  name: string,
): Span | undefined {
  const parsed = jsonObjectProperties(json, objectStart)

  if (parsed === undefined) return

  let span: Span | undefined

  for (const property of parsed.properties) {
    if (property.name === name)
      span = { start: property.valueStart, end: property.valueEnd }
  }

  return span
}
