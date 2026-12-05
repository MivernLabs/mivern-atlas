export function lineEnding(text: string | undefined): string {
  return /\r?\n/.exec(text ?? '')?.[0] ?? '\n'
}

export function toLf(text: string): string {
  return text.replaceAll('\r\n', '\n')
}

// Serializers emit LF. Keep the exact text when normalization is the only
// difference, and use the first existing line ending for a changed file.
export function serializedText(
  next: string,
  current: string | undefined,
): string {
  if (current === undefined) return next
  if (toLf(current) === next) return current

  return next.replaceAll('\n', lineEnding(current))
}
