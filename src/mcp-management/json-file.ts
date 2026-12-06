import { readStateText, portablePath } from '../files/index.ts'

export function readJsonFile(path: string): unknown {
  const label = portablePath(path)

  const invalid = (cause: unknown) =>
    new Error(`Cannot read ${label}. Save it as valid JSON and rerun Atlas.`, {
      cause,
    })

  const text = readStateText(path, invalid)

  if (text === undefined) return undefined

  try {
    return JSON.parse(text) as unknown
  } catch (cause) {
    throw invalid(cause)
  }
}
