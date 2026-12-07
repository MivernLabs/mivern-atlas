import {
  readStateBytes,
  readStateText,
  portablePath,
  stat,
} from '../files/index.ts'
import { stripJsonComments } from '../json/index.ts'

export type JsonFormat = 'JSON' | 'JSON with comments'

export function parseJsonText(
  text: string,
  format: JsonFormat = 'JSON',
): unknown {
  const json = format === 'JSON' ? text : stripJsonComments(text)

  return JSON.parse(json) as unknown
}

export function assertStandaloneFile(
  path: string,
  file = path,
): ReturnType<typeof stat> {
  const entry = stat(path)

  if (entry && (!entry.isFile() || entry.nlink > 1))
    throw new Error(
      `Expected a standalone config file at ${portablePath(file)}.`,
    )

  return entry
}

export function readStandaloneBytes(
  path: string,
  file = path,
): Buffer | undefined {
  const entry = assertStandaloneFile(path, file)

  return entry === undefined ? undefined : readStateBytes(path)
}

export function readJsonFileWithText(
  path: string,
  format: JsonFormat = 'JSON',
): { readonly text: string; readonly parsed: unknown } | undefined {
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
    return { text, parsed: parseJsonText(text, format) }
  } catch (cause) {
    throw invalid(cause)
  }
}

export function readJsonFile(
  path: string,
  format: JsonFormat = 'JSON',
): unknown {
  return readJsonFileWithText(path, format)?.parsed
}
