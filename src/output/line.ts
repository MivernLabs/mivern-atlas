type MarkedPart = {
  readonly kind:
    'pack' | 'path' | 'command' | 'skill' | 'hint' | 'major' | 'minor' | 'verb'
  readonly text: string
}

type SymbolPart = { readonly symbol: 'next' | 'info' | 'ok' | 'unchecked' }

export type OutputPart =
  string | MarkedPart | SymbolPart | { readonly dimmed: readonly OutputPart[] }

export function symbol(name: SymbolPart['symbol']): SymbolPart {
  return { symbol: name }
}

export type Tone = 'success' | 'warning' | 'error' | 'info'

// Parts retain their whitespace. Strings can also carry preformatted output.
export type OutputLine =
  | string
  | readonly OutputPart[]
  | { readonly parts: readonly OutputPart[]; readonly tone: Tone }

export function outputParts(line: OutputLine): readonly OutputPart[] {
  if (typeof line === 'string') return [line]
  if ('parts' in line) return line.parts

  return line
}

export function mark(kind: MarkedPart['kind'], text: string): MarkedPart {
  return { kind, text }
}

export function toned(
  tone: Tone,
  parts: string | readonly OutputPart[],
): OutputLine {
  return { tone, parts: typeof parts === 'string' ? [parts] : parts }
}

export function quantity(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}
