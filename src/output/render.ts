import { type Style } from '../terminal/index.ts'
import { type OutputLine, type Tone } from './line.ts'

const partRoles = {
  pack: 'pack',
  path: 'path',
  command: 'accent',
  skill: 'bold',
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
    const text = renderLine(line.parts, style)

    return style?.[toneRoles[line.tone]](text) ?? text
  }

  return line
    .map((part) => {
      if (typeof part === 'string') return part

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
