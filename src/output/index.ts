import { type Style } from '../terminal/index.ts'

type MarkedPart = {
  readonly kind: keyof Style | 'command'
  readonly text: string
}

// A line joins its parts verbatim. Plain strings can also carry preformatted
// output. The renderer inserts one newline between lines and leaves the final
// newline to the writer.
export type OutputLine = string | readonly (string | MarkedPart)[]

export function mark(kind: MarkedPart['kind'], text: string): MarkedPart {
  return { kind, text }
}

export function renderLine(line: OutputLine, style?: Style): string {
  if (typeof line === 'string') return line

  return line
    .map((part) => {
      if (typeof part === 'string') return part
      if (style === undefined) return part.text

      const role = part.kind === 'command' ? 'accent' : part.kind

      return style[role](part.text)
    })
    .join('')
}

export function renderLines(
  lines: readonly OutputLine[],
  style?: Style,
): string {
  return lines.map((line) => renderLine(line, style)).join('\n')
}
