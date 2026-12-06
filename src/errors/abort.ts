// Only the abort itself or an error that wraps it came from the signal.
export function causedByAbort(error: unknown, signal: AbortSignal): boolean {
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
