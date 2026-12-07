// Gemini permits comments but rejects trailing commas in these files.
export function stripJsonComments(text: string): string {
  return text.replace(
    /"(?:[^"\\]|\\[\s\S])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    (token) => (token.startsWith('/') ? ' ' : token),
  )
}
