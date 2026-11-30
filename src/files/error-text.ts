// An error's message as a sentence that another sentence can follow.
export function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)

  return /[.!?]$/.test(text) ? text : `${text}.`
}
