import { readStateText, portablePath } from '../files/index.ts'

export function readJsonFile(
  path: string,
  format: 'JSON' | 'JSON with comments' = 'JSON',
): unknown {
  const label = portablePath(path)

  const invalid = (cause: unknown) =>
    new Error(
      `Cannot read ${label}. Save it as valid ${format} and rerun Atlas.`,
      {
        cause,
      },
    )

  const text = readStateText(path, invalid)

  if (text === undefined) return undefined

  try {
    const json = format === 'JSON' ? text : stripJsonComments(text)

    return JSON.parse(json) as unknown
  } catch (cause) {
    throw invalid(cause)
  }
}

// Gemini permits comments but rejects trailing commas in these files.
function stripJsonComments(text: string): string {
  return text.replace(
    /"(?:[^"\\]|\\[\s\S])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    (token) => (token.startsWith('/') ? ' ' : token),
  )
}
