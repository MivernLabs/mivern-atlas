import { join } from 'node:path'
import { copilotHome } from '../hosts/index.ts'
import { type McpDriver } from './driver.ts'
import { hostCommand, hostEnvironment, references } from './host-command.ts'
import {
  otherEntryRefusal,
  configDirectory,
  readHostEntries,
} from './host-config.ts'

// Copilot 1.0.117 normalizes entries that pass its schema when it writes the file.
const copilotFields = new Set([
  'args',
  'auth',
  'command',
  'cwd',
  'deferTools',
  'disabled',
  'displayName',
  'env',
  'filterMapping',
  'headers',
  'oauthClientId',
  'oauthPublicClient',
  'oauthScopes',
  'timeout',
  'tools',
  'type',
  'url',
])

export const copilotDriver: McpDriver = {
  host: 'copilot',
  target(context) {
    const { scope, root, home, homeOverride } = context

    if (scope === 'project')
      return {
        kind: 'unsupported',
        reason:
          'Copilot CLI reads the project .mcp.json, which Claude Code shares. The Copilot CLI writes MCP entries only in user scope.',
        sharedFile: join(root, '.mcp.json'),
      }

    const env = hostEnvironment(context)
    const fallback = join(home, '.copilot')
    const directory = copilotHome(home, homeOverride)

    const config = configDirectory(
      context,
      directory,
      env.COPILOT_HOME ? 'COPILOT_HOME' : undefined,
    )

    if (typeof config !== 'string') return config

    if (directory === fallback) delete env.COPILOT_HOME
    else env.COPILOT_HOME = config

    const file = join(config, 'mcp-config.json')

    const { run, unavailable } = hostCommand(context, env, {
      name: 'Copilot',
      bin: 'copilot',
      npm: '@github/copilot',
    })

    const read = () => readHostEntries(file, 'mcpServers')

    return {
      kind: 'supported',
      file,
      unavailable,
      expectedEntry({ command, args = [], env = [] }) {
        return {
          tools: ['*'],
          type: 'local',
          command,
          args,
          ...(env.length > 0 && { env: Object.fromEntries(references(env)) }),
        }
      },
      read,
      writeRefusal(name, entries) {
        return otherEntryRefusal({
          entries,
          name,
          host: 'Copilot CLI',
          unsafeFields: (entry) =>
            Object.keys(entry).filter((key) => !copilotFields.has(key)),
        })
      },
      add(name, { command, args = [], env = [] }, signal) {
        const envArgs = references(env).flatMap(([key, value]) => [
          '--env',
          key + '=' + value,
        ])

        return run(
          ['mcp', 'add', ...envArgs, name, '--', command, ...args],
          signal,
        )
      },
      remove(name, signal) {
        return run(['mcp', 'remove', name], signal)
      },
    }
  },
}
