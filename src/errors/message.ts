// Shown when an error cannot be turned into text, such as an object without
// a prototype or a message getter that throws.
const unprintable = 'Atlas stopped on an error it cannot print.'

// Shown for a thrown value with no text, such as an empty string.
const blank = 'Atlas stopped on an error with no message.'

export function errorMessage(error: unknown): string {
  try {
    if (!(error instanceof Error)) return String(error) || blank

    // An empty message, as in `new TypeError()`, falls back to the error's name.
    return String(error.message) || String(error.name) || 'Error'
  } catch {
    return unprintable
  }
}
