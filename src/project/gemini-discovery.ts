import { join, normalize, resolve } from 'node:path'
import { portablePath, stat } from '../files/index.ts'
import { geminiSystemPaths, secureGeminiSystemFile } from '../hosts/index.ts'
import { record, stripJsonComments } from '../json/index.ts'
import {
  readSettings,
  type SettingsReporter,
  safeRelative,
  settingList,
} from './host-settings.ts'

type GeminiDiscovery = {
  readonly markers: readonly string[] | undefined
  readonly files: readonly string[]
}

export function geminiDiscovery(
  home: string,
  options: {
    workspace: string
    override?: string | undefined
    report: SettingsReporter
  },
): GeminiDiscovery {
  const { workspace, override, report } = options

  const user =
    override === undefined && process.env.GEMINI_CLI_HOME
      ? resolve(process.env.GEMINI_CLI_HOME)
      : home

  const settings = '.gemini/settings.json'

  const { systemSettings, systemDefaults } = geminiSystemPaths(
    process.cwd(),
    process.env,
  )

  const parse = (text: string): unknown =>
    JSON.parse(stripJsonComments(text)) as unknown

  const fallback =
    'Atlas uses the other Gemini settings or the defaults GEMINI.md and .git.'

  const layers = [
    { path: systemSettings, system: true },
    { path: join(workspace, settings) },
    { path: join(user, settings) },
    { path: systemDefaults, system: true },
  ]

  let files: readonly string[] | undefined
  let markers: readonly string[] | undefined

  for (const { path, system } of layers) {
    if (system && !readableSystemFile(path, fallback, report)) continue

    const config = readSettings(path, parse, fallback, report)
    const context = config?.settings.context

    if (context === undefined) continue

    if (!record(context)) {
      report(path, `Gemini context must be an object. ${fallback}`)
      continue
    }

    const { fileName, memoryBoundaryMarkers } = context

    if (files === undefined && fileName !== undefined) {
      const candidates = typeof fileName === 'string' ? [fileName] : fileName

      if (
        Array.isArray(candidates) &&
        candidates.every((value) => typeof value === 'string')
      ) {
        const names = candidates.map((name) =>
          portablePath(normalize(name.trim())),
        )

        const selected = names.filter(
          (name) => name !== '.' && safeRelative(name),
        )

        files = selected.length ? selected : ['GEMINI.md']

        if (names.some((name) => !safeRelative(name)))
          report(
            path,
            selected.length
              ? 'Atlas skips unsafe context.fileName entries and uses the remaining filenames.'
              : 'Atlas skips unsafe context.fileName entries and uses GEMINI.md.',
          )
      } else {
        report(
          path,
          'context.fileName must be a string or an array of strings. Atlas uses GEMINI.md.',
        )

        files = ['GEMINI.md']
      }
    }

    if (markers === undefined && memoryBoundaryMarkers !== undefined) {
      const values = settingList(memoryBoundaryMarkers, {
        path,
        field: 'context.memoryBoundaryMarkers',
        fallback: '.git',
        report,
      })

      const selected = values?.filter(
        (name) => safeRelative(name) && !name.includes('..'),
      )

      markers = selected ?? ['.git']

      if (selected && selected.length !== values?.length)
        report(
          path,
          selected.length
            ? 'Atlas skips unsafe context.memoryBoundaryMarkers and uses the remaining markers.'
            : 'Atlas skips unsafe context.memoryBoundaryMarkers and uses the working directory as the root.',
        )
    }
  }

  return { files: files ?? ['GEMINI.md'], markers }
}

function readableSystemFile(
  path: string,
  fallback: string,
  report: SettingsReporter,
): boolean {
  try {
    if (!stat(path)) return false
    if (process.platform !== 'win32' && secureGeminiSystemFile(path))
      return true
  } catch {
    // System settings are optional and can be unreadable on a shared machine.
  }

  report(path, `Atlas could not verify Gemini system settings. ${fallback}`)

  return false
}
