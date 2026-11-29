const builtInErrors = [
  TypeError,
  RangeError,
  ReferenceError,
  SyntaxError,
  EvalError,
  URIError,
  AggregateError,
]

// Atlas raises a plain Error for a refusal it expects, such as a pack that is
// not selected. A bug or an environment failure shows up as a thrown value
// that is not an Error, a built-in JavaScript error, or an error with an
// errno code such as EACCES.
export function isUnexpectedError(error: unknown): boolean {
  if (!(error instanceof Error)) return true

  if (builtInErrors.some((type) => error instanceof type)) return true

  try {
    return (
      'code' in error &&
      typeof error.code === 'string' &&
      /^E[A-Z0-9]+$/.test(error.code)
    )
  } catch {
    // A code getter that throws marks an error Atlas did not raise itself.
    return true
  }
}
