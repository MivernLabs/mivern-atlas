import { type OutputLine, type OutputPart } from '../../output/index.ts'

export type Diagnostic = {
  ok: boolean
  file: string
  message: OutputLine
  level: 'ok' | 'info' | 'warn' | 'fail'
  action?: readonly OutputPart[]
}

export function diagnostic(
  level: Diagnostic['level'],
  file: string,
  message: OutputLine,
  action?: readonly OutputPart[],
): Diagnostic {
  return {
    ok: level !== 'fail',
    file,
    message,
    level,
    ...(action && { action }),
  }
}
