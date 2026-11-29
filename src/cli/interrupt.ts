import { setImmediate } from 'node:timers/promises'

// Runs a command with Ctrl+C turned into an abort signal. The handler only
// aborts the signal, so a command never stops in the middle of a rename. An
// interrupted run exits with 130 once the command has released its locks.
export async function withInterrupt(
  run: (signal: AbortSignal) => Promise<void>,
  reportError: (error: unknown) => void,
): Promise<void> {
  const controller = new AbortController()
  const interrupt = () => controller.abort()
  let failure: { readonly error: unknown } | undefined

  process.on('SIGINT', interrupt)

  try {
    await run(controller.signal)
  } catch (error) {
    failure = { error }
  }

  // Bun queues a SIGINT that arrives during synchronous work, such as a write,
  // and dispatches it on a later turn of the event loop. Yielding once lets the
  // listener see it before the exit status is chosen.
  await setImmediate()
  process.off('SIGINT', interrupt)

  if (failure && !causedByAbort(failure.error, controller.signal))
    reportError(failure.error)

  if (controller.signal.aborted) process.exitCode = 130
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
