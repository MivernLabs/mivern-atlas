import { mark, type OutputLine } from '../../output/index.ts'
export type Diagnostic = {
  ok: boolean
  file: string
  message: OutputLine
  level: 'ok' | 'info' | 'warn' | 'fail'
}

export function diagnostic(
  level: Diagnostic['level'],
  file: string,
  message: OutputLine,
): Diagnostic {
  return { ok: level !== 'fail', file, message, level }
}

const levelStyle = {
  ok: 'success',
  info: 'hint',
  warn: 'warning',
  fail: 'error',
} as const

export function diagnosticLine({
  level,
  file,
  message,
}: Diagnostic): OutputLine {
  return [
    mark(levelStyle[level], level.toUpperCase()),
    ' ',
    mark('path', file),
    ': ',
    ...(typeof message === 'string' ? [message] : message),
  ]
}
