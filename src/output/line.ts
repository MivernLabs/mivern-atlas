type MarkedPart = {
  readonly kind: 'pack' | 'path' | 'command' | 'skill'
  readonly text: string
}

export type OutputPart = string | MarkedPart

export type Tone = 'success' | 'warning' | 'error' | 'info'

// Parts retain their whitespace. Strings can also carry preformatted output.
export type OutputLine =
  | string
  | readonly OutputPart[]
  | { readonly parts: readonly OutputPart[]; readonly tone: Tone }

export function mark(kind: MarkedPart['kind'], text: string): MarkedPart {
  return { kind, text }
}

export function toned(
  tone: Tone,
  parts: string | readonly OutputPart[],
): OutputLine {
  return { tone, parts: typeof parts === 'string' ? [parts] : parts }
}
