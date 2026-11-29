import { isUnicodeSupported, terminalSymbols } from './symbols.ts'

export function pickerColumns(): number {
  return process.stderr.columns || 80
}

export function fitPickerText(text: string, width: number): string {
  if (Bun.stringWidth(text) <= width) return text

  const ellipsis = isUnicodeSupported() ? '…' : '...'
  const room = width - Bun.stringWidth(ellipsis)

  if (room <= 0) return ''

  return Bun.sliceAnsi(text, 0, room).trimEnd() + ellipsis
}

export function pickerRow(
  label: string,
  detail: string,
  { suffix = '', compact = label }: { suffix?: string; compact?: string } = {},
): string {
  const prefix = 3 + Bun.stringWidth(terminalSymbols().unchecked)
  const width = pickerColumns() - prefix - Bun.stringWidth(suffix)
  const main = Bun.stringWidth(label) <= width ? label : compact
  const remaining = width - Bun.stringWidth(main)

  if (remaining <= 0) return fitPickerText(main, width)

  return main + fitPickerText(detail, remaining)
}

export function wrapPickerWords(
  words: readonly string[],
  {
    width,
    indent = '',
    separator = ' ',
  }: {
    width: number
    indent?: string
    separator?: string
  },
): string {
  const lines: string[] = []
  let line = indent

  for (const word of words) {
    const next = line === indent ? indent + word : line + separator + word

    if (Bun.stringWidth(next) > width && line !== indent) {
      lines.push(line)
      line = indent + word
    } else {
      line = next
    }
  }

  lines.push(line)

  return lines.join('\n')
}
