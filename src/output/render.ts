import { terminalSymbols, type Style } from '../terminal/index.ts'
import { type OutputLine, type Tone } from './line.ts'

const partRoles = {
  pack: 'pack',
  path: 'path',
  command: 'accent',
  skill: 'bold',
  hint: 'hint',
  major: 'warning',
  minor: 'accent',
} as const satisfies Record<string, keyof Style>

const toneRoles = {
  success: 'success',
  warning: 'warning',
  error: 'error',
  info: 'hint',
} as const satisfies Record<Tone, keyof Style>

export function renderLine(line: OutputLine, style?: Style): string {
  if (typeof line === 'string') return line

  if ('parts' in line) {
    return renderLine(line.parts, style)
  }

  return line
    .map((part) => {
      if (typeof part === 'string') return part

      if ('symbol' in part) {
        const symbol = terminalSymbols()[part.symbol]

        return style?.hint(symbol) ?? symbol
      }

      return style?.[partRoles[part.kind]](part.text) ?? part.text
    })
    .join('')
}

export function renderLines(
  lines: readonly OutputLine[],
  style?: Style,
): string {
  return lines.map((line) => renderLine(line, style)).join('\n')
}

const toneSymbols = {
  success: 'ok',
  warning: 'warn',
  error: 'fail',
  info: 'info',
} as const satisfies Record<Tone, keyof ReturnType<typeof terminalSymbols>>

export function renderStatusLine(line: OutputLine, style: Style): string {
  if (typeof line === 'string' || !('tone' in line))
    return renderLine(line, style)

  const { tone, parts } = line
  const paint = style[toneRoles[tone]]
  const symbol = paint(terminalSymbols()[toneSymbols[tone]])
  const [first, ...rest] = parts

  if (tone !== 'error' && typeof first === 'string') {
    const verb = /^\S+/.exec(first)?.[0] ?? ''

    return [
      symbol,
      ' ',
      paint(verb),
      first.slice(verb.length),
      renderLine(rest, style),
    ].join('')
  }

  return `${symbol} ${renderLine(parts, style)}`
}
