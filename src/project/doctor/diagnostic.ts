import { mark, toned, type OutputLine } from '../../output/index.ts'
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

const levelTone = {
  ok: 'success',
  info: 'info',
  warn: 'warning',
  fail: 'error',
} as const

export function diagnosticLine({
  level,
  file,
  message,
}: Diagnostic): OutputLine {
  const parts =
    typeof message === 'string'
      ? [message]
      : 'parts' in message
        ? message.parts
        : message

  return toned(levelTone[level], [
    `${level.toUpperCase()} `,
    mark('path', file),
    ': ',
    ...parts,
  ])
}
