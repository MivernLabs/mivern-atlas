// Shown when an error cannot be turned into text, such as an object without
// a prototype or a message getter that throws.
const unprintable = 'Atlas stopped on an error it cannot print.'

export function errorMessage(error: unknown): string {
  try {
    if (!(error instanceof Error)) return String(error)

    // An empty message, as in `new TypeError()`, falls back to the error's name.
    return String(error.message) || String(error.name) || 'Error'
  } catch {
    return unprintable
  }
}
