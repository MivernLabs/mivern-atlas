import {
  readStateBytes,
  readStateText,
  portablePath,
  stat,
} from '../files/index.ts'
import { stripJsonComments } from '../json/index.ts'

export type JsonFormat =
  'strict-json' | 'json-comments-no-trailing-commas' | 'jsonc'

export function parseJsonText(
  text: string,
  format: JsonFormat = 'strict-json',
): unknown {
  const withoutComments =
    format === 'strict-json' ? text : stripJsonComments(text)

  const json =
    format === 'jsonc'
      ? withoutComments.replace(
          /"(?:[^"\\]|\\[\s\S])*"|,(?=[ \t\r\n]*[}\]])/g,
          (token, offset: number) => {
            if (token !== ',') return token

            let previous = offset - 1
            while (
              previous >= 0 &&
              /[ \t\r\n]/.test(withoutComments.charAt(previous))
            )
              previous--

            return /[{[]/.test(withoutComments.charAt(previous)) ? token : ' '
          },
        )
      : withoutComments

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
  format: JsonFormat = 'strict-json',
): { readonly text: string; readonly parsed: unknown } | undefined {
  const label = portablePath(path)

  const syntax =
    format === 'jsonc'
      ? 'JSONC'
      : format === 'json-comments-no-trailing-commas'
        ? 'JSON with comments and without trailing commas'
        : 'JSON'

  const invalid = (cause: unknown) =>
    new Error(
      `Cannot read ${label}. Save it as valid ${syntax} and rerun Atlas.`,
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
  format: JsonFormat = 'strict-json',
): unknown {
  return readJsonFileWithText(path, format)?.parsed
}
