import { terminalSymbols } from '../../src/terminal/index.ts'

export function diagnosticRow(
  level: 'ok' | 'fail' | 'warn' | 'info',
  file: string,
  message = '',
): RegExp {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const prefix = terminalSymbols()[level]

  return new RegExp(
    `^  ${escape(prefix)} ${escape(file)} {2,}${escape(message)}`,
    'm',
  )
}
