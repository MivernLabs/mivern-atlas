import { readFileSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { isProgrammingError } from '../errors/index.ts'
import { type DriverContext, type McpWarning } from './driver.ts'
import { yamlStringKeys } from './yaml/index.ts'

// Goose v1.61.0 loads the system config, then each path in
// GOOSE_ADDITIONAL_CONFIG_FILES, then the user file, and merges an
// extension's fields across them (crates/goose/src/config/base.rs:157-179
// and 205-207). It reads each path as given, so a relative path resolves
// against Goose's working folder. Atlas resolves it against its own. With
// --home, Atlas reads only the selected home.
export function gooseSources(context: DriverContext): readonly string[] {
  if (context.homeOverride !== undefined) return []

  const system =
    process.platform === 'win32'
      ? join(
          process.env.PROGRAMDATA ?? 'C:\\ProgramData',
          'goose',
          'config.yaml',
        )
      : '/etc/goose/config.yaml'

  const additional = (process.env.GOOSE_ADDITIONAL_CONFIG_FILES ?? '')
    .split(delimiter)
    .filter((path) => path !== '')
    .map((path) => resolve(path))

  return [system, ...additional]
}

// Atlas never writes these sources, so it follows links when it reads them.
// Goose skips a source it cannot read or parse (base.rs:528-552), so Atlas
// does too.
export function sourceWarnings({
  sources,
  userFile,
  replaced,
}: {
  readonly sources: readonly string[]
  readonly userFile: string
  // EXTENSIONS is set, so Goose ignores the file's extensions.
  readonly replaced: boolean
}): (name: string) => readonly McpWarning[] {
  const named = sources.flatMap((file) => {
    const names = readNames(file)

    return names === undefined ? [] : [{ file, names }]
  })

  const environment: readonly McpWarning[] = replaced
    ? [
        {
          file: userFile,
          message: (shown) =>
            `Goose reads extensions from the EXTENSIONS environment variable instead of ${shown}.`,
        },
      ]
    : []

  return (name) => [
    ...named
      .filter(({ names }) => names.has(name))
      .map(({ file }) => ({
        file,
        message: (shown: string) =>
          `Goose merges extensions.${name} from ${shown} into the entry Atlas manages.`,
      })),
    ...environment,
  ]
}

function readNames(file: string): ReadonlySet<string> | undefined {
  let text: string

  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if (isProgrammingError(error)) throw error

    return
  }

  return yamlStringKeys(text, 'extensions')
}
