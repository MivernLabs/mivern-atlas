import { type Diagnostic, renderLine } from '../../output/index.ts'

export type DiagnosticJson = {
  ok: boolean
  file: string
  message: string
  level: Diagnostic['level']
  action?: string
  why?: string
  next?: string[]
}

export function doctorJson(
  diagnostics: readonly Diagnostic[],
): DiagnosticJson[] {
  return diagnostics.map(({ action, recovery, ...item }) => {
    const text = action === undefined ? undefined : renderLine(action)
    const message = renderLine(item.message)

    return {
      ...item,
      message: text === undefined ? message : `${message} ${text}`,
      ...(text === undefined ? {} : { action: text }),
      ...(recovery && {
        ...(recovery.why && { why: recovery.why }),
        next: recovery.next.map((step) =>
          typeof step === 'string' ? step : renderLine(step),
        ),
      }),
    }
  })
}
