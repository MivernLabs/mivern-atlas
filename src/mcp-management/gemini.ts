import { join, resolve } from 'node:path'
import { writePath } from '../files/index.ts'
import { record } from '../json/index.ts'
import { mcpServersTables } from './json-tables.ts'
import {
  HostCommandError,
  UntrustedWorkspaceError,
  type McpDriver,
} from './driver.ts'
import { hostCommand, hostEnvironment } from './host-command.ts'
import { configDirectory, readHostEntries } from './host-config.ts'
import { geminiProjectTrust } from './gemini-trust.ts'
import { hasGeminiPlaceholder } from './gemini-env.ts'

const reservedNames = new Set(['__proto__', 'constructor', 'prototype'])

const trustHelp =
  'Open Gemini CLI in the project and check folder trust with /permissions.'

export const geminiDriver: McpDriver = {
  host: 'gemini',
  target(context) {
    const { scope, root, home, homeOverride } = context
    const env = hostEnvironment(context)

    if (homeOverride !== undefined) {
      delete env.GEMINI_CLI_HOME
      delete env.GEMINI_CLI_TRUSTED_FOLDERS_PATH
    }

    if (env.GEMINI_CLI_HOME) env.GEMINI_CLI_HOME = resolve(env.GEMINI_CLI_HOME)

    const config =
      scope === 'project'
        ? join(root, '.gemini')
        : configDirectory(
            context,
            join(env.GEMINI_CLI_HOME || home, '.gemini'),
            env.GEMINI_CLI_HOME ? 'GEMINI_CLI_HOME' : undefined,
          )

    if (typeof config !== 'string') return config

    const file = join(config, 'settings.json')

    const { run, unavailable } = hostCommand(context, env, {
      name: 'Gemini',
      bin: 'gemini',
      npm: '@google/gemini-cli',
      failure(excerpt) {
        if (scope !== 'project') return

        if (
          excerpt.includes(
            'Please use --scope user to edit settings in the home directory.',
          )
        )
          return new HostCommandError(
            'Gemini CLI uses user scope for its home directory. Use --scope user with Atlas.',
          )

        if (
          excerpt.includes('Cannot modify settings in an untrusted workspace.')
        )
          return new UntrustedWorkspaceError(
            'Gemini CLI refused to write project settings. ' + trustHelp,
          )
      },
    })

    const geminiHome = env.GEMINI_CLI_HOME || home
    let projectTrust: ReturnType<typeof geminiProjectTrust> | undefined

    return {
      kind: 'supported',
      file,
      writer: {
        method: 'gemini',
        format: 'json-comments-no-trailing-commas',
        tables: mcpServersTables,
      },
      unavailable,
      unsupportedSelection(name, { command, args = [], env = [] }) {
        if (
          env.length > 0 ||
          hasGeminiPlaceholder(command) ||
          args.some(hasGeminiPlaceholder)
        )
          return {
            reason:
              'Gemini CLI can expand environment references and save their values to settings.json. Atlas refuses Gemini selections with environment references.',
            shortReason:
              'Gemini needs a selection without environment references.',
          }

        if (reservedNames.has(name))
          return {
            reason: `Gemini CLI cannot save the server name "${name}". Choose another server name.`,
            shortReason: `Gemini needs a server name other than "${name}".`,
          }

        if (command.startsWith('-'))
          return {
            reason:
              'Gemini CLI treats a command starting with a hyphen as an option. Use a path to the executable.',
            shortReason:
              'Use an executable path for Gemini if the command starts with a hyphen.',
          }

        const changed = args.findIndex(changesGeminiArgument)

        if (changed !== -1)
          return {
            reason: `Gemini CLI would rewrite argument ${changed + 1}. Use a spelling Gemini preserves as written.`,
            shortReason: `Gemini would rewrite argument ${changed + 1}.`,
          }
      },
      expectedEntry({ command, args = [] }) {
        return { command, args }
      },
      normalizeEntry(entry) {
        return Array.isArray(entry.args)
          ? {
              ...entry,
              args: entry.args.map((arg: unknown) =>
                typeof arg === 'number' ? String(arg) : arg,
              ),
            }
          : entry
      },
      read() {
        if (scope === 'project') writePath(root, file, false)

        return readHostEntries(
          file,
          'mcpServers',
          'json-comments-no-trailing-commas',
        )
      },
      workspaceTrust(intent) {
        if (scope !== 'project') return

        projectTrust ??= geminiProjectTrust(root, geminiHome, env)

        if (projectTrust === 'trusted') return

        if (projectTrust === 'windows-system-settings') {
          const nextSteps = {
            add: 'Use --host gemini to let Gemini CLI decide.',
            remove: 'Remove the entry in Gemini CLI.',
            sync: 'Manage the entry in Gemini CLI.',
          }

          return {
            kind: 'unknown',
            reason:
              'Atlas cannot verify Gemini system settings on Windows. ' +
              nextSteps[intent],
          }
        }

        const reason =
          projectTrust === 'untrusted'
            ? 'Gemini does not trust this project.'
            : 'Atlas could not confirm Gemini trusts this project.'

        return { kind: projectTrust, reason: reason + ' ' + trustHelp }
      },
      writeRefusal(name, entries) {
        const affected: string[] = []

        for (const [other, entry] of Object.entries(entries)) {
          if (other === name) continue

          const fields = placeholderFields(entry, '')

          if (fields.length > 0)
            affected.push(`"${other}" (${fields.join(', ')})`)
        }

        if (affected.length > 0)
          return `Gemini CLI could expand environment references and save their values in other MCP entries. Review ${affected.join(', ')} in Gemini settings before rerunning Atlas.`
      },
      add(name, { command, args = [] }, { signal }) {
        return run(
          ['mcp', 'add', '-s', scope, name, command, '--', ...args],
          signal,
        )
      },
      replace: 'add',
      remove(name, signal) {
        return run(['mcp', 'remove', '-s', scope, name], signal)
      },
    }
  },
}

function changesGeminiArgument(arg: string): boolean {
  // Gemini bundles yargs-parser 21.1.1 and stringifies the parsed positionals.
  const numeric =
    /^0x[0-9a-f]+$/i.test(arg) ||
    (!/^0[^.]/.test(arg) && /^-?(?:\d+(?:\.\d*)?|\.\d+)(e[-+]?\d+)?$/.test(arg))

  return (
    numeric &&
    Number.isSafeInteger(Math.floor(Number.parseFloat(arg))) &&
    String(Number(arg)) !== arg
  )
}

function placeholderFields(value: unknown, field: string): string[] {
  if (typeof value === 'string')
    return hasGeminiPlaceholder(value) ? [field || '(entire entry)'] : []

  if (Array.isArray(value))
    return value.flatMap((item: unknown, index) =>
      placeholderFields(item, `${field}[${index}]`),
    )

  if (record(value))
    return Object.entries(value).flatMap(([key, item]) =>
      placeholderFields(item, field ? field + '.' + key : key),
    )

  return []
}
