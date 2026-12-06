import { setImmediate } from 'node:timers/promises'
import { PickerCancelled, withTerminalOutput } from '../terminal/index.ts'

// Abort on Ctrl+C, SIGTERM or SIGHUP. Let the command finish its writes and release
// its locks before setting the exit code.
export function withInterrupt(
  run: (signal: AbortSignal) => Promise<void>,
  reportError: (error: unknown) => void,
): Promise<void> {
  return withTerminalOutput(async (disconnectTerminal) => {
    const controller = new AbortController()
    let exitCode: 129 | 130 | 143 | undefined
    let failure: { readonly error: unknown } | undefined

    const abort = (code: 129 | 130 | 143) => {
      exitCode ??= code
      controller.abort()
    }

    const interrupt = () => abort(130)
    const terminate = () => abort(143)

    const hangup = () => {
      // Bun can exit with 1 if cleanup writes to a disconnected TTY.
      disconnectTerminal(() => abort(129))
    }

    const posix = process.platform !== 'win32'

    process.on('SIGINT', interrupt)

    if (posix) {
      process.on('SIGTERM', terminate)
      process.on('SIGHUP', hangup)
    }

    try {
      await run(controller.signal)
    } catch (error) {
      failure = { error }
    }

    // Bun queues a signal that arrives during synchronous work, such as a write,
    // and dispatches it on a later turn of the event loop. Yielding once lets the
    // listener see it before the exit status is chosen.
    await setImmediate()
    process.off('SIGINT', interrupt)

    if (posix) {
      process.off('SIGTERM', terminate)
      process.off('SIGHUP', hangup)
    }

    if (failure) {
      if (failure.error instanceof PickerCancelled) interrupt()
      else if (!causedByAbort(failure.error, controller.signal))
        reportError(failure.error)
    }

    if (exitCode !== undefined) process.exitCode = exitCode
  })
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
