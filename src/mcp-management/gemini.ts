import { join, resolve } from 'node:path'
import { writePath } from '../files/index.ts'
import { type McpDriver } from './driver.ts'
import { hostCommand, hostEnvironment } from './host-command.ts'
import { configDirectory, readHostEntries, references } from './host-config.ts'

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
            'GEMINI_CLI_HOME',
          )

    if (typeof config !== 'string') return config

    const file = join(config, 'settings.json')

    const { run, unavailable } = hostCommand(context, env, {
      name: 'Gemini',
      bin: 'gemini',
      npm: '@google/gemini-cli',
      failureHelp(excerpt) {
        if (scope === 'project' && /untrusted workspace/i.test(excerpt))
          return ' Gemini does not trust this folder. Open Gemini CLI in the project, use /permissions to trust the folder, then rerun Atlas.'
      },
    })

    return {
      kind: 'supported',
      file,
      unavailable,
      unsupportedSelection(name, { command }) {
        if (name === 'constructor')
          return {
            reason:
              'Gemini CLI cannot save the server name "constructor". Choose another server name.',
            shortReason: 'Gemini needs a server name other than "constructor".',
          }

        if (command.startsWith('-'))
          return {
            reason:
              'Gemini CLI treats a command starting with a hyphen as an option. Use a path to the executable.',
            shortReason:
              'Use an executable path for Gemini if the command starts with a hyphen.',
          }
      },
      expectedEntry({ command, args = [], env = [] }) {
        return {
          command,
          args,
          ...(env.length > 0 && { env: Object.fromEntries(references(env)) }),
        }
      },
      read() {
        if (scope === 'project') writePath(root, file, false)

        return readHostEntries(file, 'mcpServers', 'JSON with comments')
      },
      add(name, { command, args = [], env = [] }, signal) {
        const envArgs = references(env).flatMap(([key, value]) => [
          '-e',
          key + '=' + value,
        ])

        return run(
          ['mcp', 'add', '-s', scope, ...envArgs, name, command, '--', ...args],
          signal,
        )
      },
      remove(name, signal) {
        return run(['mcp', 'remove', '-s', scope, name], signal)
      },
    }
  },
}
