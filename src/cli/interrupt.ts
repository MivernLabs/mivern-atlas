export async function withInterrupt(
  run: (signal: AbortSignal) => Promise<void>,
  reportError: (error: unknown) => void,
): Promise<void> {
  const controller = new AbortController()
  const interrupt = () => controller.abort()

  process.on('SIGINT', interrupt)

  try {
    await run(controller.signal)
  } catch (error) {
    if (!controller.signal.aborted) reportError(error)
  } finally {
    process.off('SIGINT', interrupt)

    if (controller.signal.aborted) process.exitCode = 130
  }
}
