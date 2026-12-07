import { realpathSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute } from 'node:path'
import { errorMessage } from '../errors/index.ts'
import { readStateText, stat } from '../files/index.ts'
import { record } from '../json/index.ts'
import { type GuidanceReader } from './guidance-read.ts'

export type SettingsReporter = GuidanceReader['report']

export function readSettings(
  path: string,
  parse: (text: string) => unknown,
  fallback: string,
  report: SettingsReporter,
): { settings: Record<string, unknown>; text: string } | undefined {
  try {
    const entry = statSync(path, { throwIfNoEntry: false })

    if (!entry) {
      if (stat(path)?.isSymbolicLink())
        throw new Error('The settings link has no target.')

      const parent = dirname(path)

      if (
        stat(parent)?.isSymbolicLink() &&
        !statSync(parent, { throwIfNoEntry: false })
      )
        throw new Error(`The ${basename(parent)} link has no target.`)

      return undefined
    }

    const text = readStateText(realpathSync(path))

    if (text === undefined) return undefined

    let config: unknown

    try {
      config = parse(text)
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error

      // Some parsers quote configuration values in their exception text.
      const format = parse === Bun.TOML.parse ? 'TOML' : 'JSON'

      const reason =
        format === 'TOML' &&
        error.message.startsWith(
          'TOML Parse error: Integer cannot be losslessly represented',
        )
          ? "The file contains an integer outside JavaScript's safe range (±9,007,199,254,740,991)."
          : `The file contains invalid ${format} syntax.`

      throw new Error(reason, { cause: error })
    }

    if (record(config)) return { settings: config, text }

    throw new Error('Expected a settings object.')
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOTDIR') return undefined

    report(
      path,
      `Atlas could not use the host settings file. ${errorMessage(error)} ${fallback}`,
    )

    return undefined
  }
}

export function settingList(
  value: unknown,
  {
    path,
    field,
    fallback,
    report,
  }: {
    path: string
    field: string
    fallback: string
    report: SettingsReporter
  },
): string[] | undefined {
  if (value === undefined) return undefined
  if (Array.isArray(value) && value.every((item) => typeof item === 'string'))
    return value

  report(path, `${field} must contain strings. Atlas uses ${fallback}.`)

  return undefined
}

export function safeRelative(name: string): boolean {
  return (
    !isAbsolute(name) &&
    !/[\\:\0]/.test(name) &&
    name.split('/').every((component) => component !== '..')
  )
}
