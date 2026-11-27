export type Diagnostic = {
  ok: boolean
  file: string
  message: string
  level: 'ok' | 'info' | 'warn' | 'fail'
}

export function diagnostic(
  level: Diagnostic['level'],
  file: string,
  message: string,
): Diagnostic {
  return { ok: level !== 'fail', file, message, level }
}
