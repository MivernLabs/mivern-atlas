import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isProgrammingError } from '../errors/index.ts'
import { type DriverContext, type McpWarning } from './driver.ts'
import { yamlStringKeys } from './yaml/index.ts'

type Source = { readonly file: string; readonly asGiven?: true }

// Goose v1.61.0 loads the system config, then each path in
// GOOSE_ADDITIONAL_CONFIG_FILES, then the user file, and merges an
// extension's fields across them (crates/goose/src/config/base.rs:157-179
// and 205-207). It reads each path as given (base.rs:175-179), so the OS
// resolves a relative path against the working folder and follows a link
// before `..`. Atlas reads the same string from its own working folder.
// With --home, Atlas reads only the selected home.
export function gooseSources(context: DriverContext): readonly Source[] {
  if (context.homeOverride !== undefined) return []

  const system =
    process.platform === 'win32'
      ? join(
          process.env.PROGRAMDATA ?? 'C:\\ProgramData',
          'goose',
          'config.yaml',
        )
      : '/etc/goose/config.yaml'

  const additional = splitPaths(
    process.env.GOOSE_ADDITIONAL_CONFIG_FILES ?? '',
    process.platform,
  ).map((file) => ({ file, asGiven: true as const }))

  return [{ file: system }, ...additional]
}

// Rust's env::split_paths. Unix splits on `:`. Windows splits on `;` outside
// double quotes and drops the quotes. Goose skips an empty entry, because
// an empty path does not exist.
export function splitPaths(value: string, platform: NodeJS.Platform): string[] {
  if (platform !== 'win32')
    return value.split(':').filter((path) => path !== '')

  const paths: string[] = []
  let current = ''
  let quoted = false

  for (const char of value) {
    if (char === '"') quoted = !quoted
    else if (char === ';' && !quoted) {
      paths.push(current)
      current = ''
    } else current += char
  }

  return [...paths, current].filter((path) => path !== '')
}

// Atlas never writes these sources, so it follows links when it reads them.
// Goose skips a source it cannot read or parse (base.rs:528-552), so Atlas
// does too.
export function sourceWarnings({
  sources,
  userFile,
  replaced,
}: {
  readonly sources: readonly Source[]
  readonly userFile: string
  // EXTENSIONS is set, so Goose ignores the file's extensions.
  readonly replaced: boolean
}): (name: string) => readonly McpWarning[] {
  const named = sources.flatMap((source) => {
    const names = readNames(source.file)

    return names === undefined ? [] : [{ ...source, names }]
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
      .map(({ file, asGiven }) => ({
        file,
        asGiven,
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
