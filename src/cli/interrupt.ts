import { setImmediate } from 'node:timers/promises'
import { PickerCancelled } from '../terminal/index.ts'

// Abort on Ctrl+C or SIGTERM. Let the command finish its writes and release
// its locks before setting the exit code.
export async function withInterrupt(
  run: (signal: AbortSignal) => Promise<void>,
  reportError: (error: unknown) => void,
): Promise<void> {
  const controller = new AbortController()
  let exitCode: 130 | 143 | undefined
  let failure: { readonly error: unknown } | undefined

  const abort = (code: 130 | 143) => {
    exitCode ??= code
    controller.abort()
  }

  const interrupt = () => abort(130)
  const terminate = () => abort(143)
  const handlesTerm = process.platform !== 'win32'

  process.on('SIGINT', interrupt)

  if (handlesTerm) process.on('SIGTERM', terminate)

  try {
    await run(controller.signal)
  } catch (error) {
    if (error instanceof PickerCancelled) interrupt()
    else failure = { error }
  }

  // Bun queues a signal that arrives during synchronous work, such as a write,
  // and dispatches it on a later turn of the event loop. Yielding once lets the
  // listener see it before the exit status is chosen.
  await setImmediate()
  process.off('SIGINT', interrupt)

  if (handlesTerm) process.off('SIGTERM', terminate)

  if (failure && !causedByAbort(failure.error, controller.signal))
    reportError(failure.error)

  if (exitCode !== undefined) process.exitCode = exitCode
}

// The abort itself, or an error that wraps it, needs no report. Any other
// error, such as EACCES during cleanup after Ctrl+C, still prints.
function causedByAbort(error: unknown, signal: AbortSignal): boolean {
  if (!signal.aborted) return false

  const seen = new Set<unknown>()
  let current = error

  while (current instanceof Error && !seen.has(current)) {
    if (current === signal.reason) return true

    seen.add(current)
    current = current.cause
  }

  return current === signal.reason
}
