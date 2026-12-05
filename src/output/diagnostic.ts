import { type OutputLine, type OutputPart } from './line.ts'

export type DiagnosticRecovery = {
  why: string | undefined
  next: readonly (string | readonly OutputPart[])[]
}

export type Diagnostic = {
  ok: boolean
  file: string
  message: OutputLine
  level: 'ok' | 'info' | 'warn' | 'fail'
  action?: readonly OutputPart[]
  recovery?: DiagnosticRecovery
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
