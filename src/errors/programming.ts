// A bug in Atlas, not a failure of the files it reads. Callers rethrow it
// instead of turning it into a user-facing message.
export function isProgrammingError(error: unknown): boolean {
  return (
    error instanceof TypeError ||
    error instanceof ReferenceError ||
    error instanceof RangeError
  )
}
