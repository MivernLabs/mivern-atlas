import { join } from 'node:path'
import { copilotHome } from '../hosts/index.ts'
import { mcpServersTables } from './json-tables.ts'
import { type HostEntries, type McpDriver } from './driver.ts'
import { hostCommand, hostEnvironment, references } from './host-command.ts'
import {
  otherEntryRefusal,
  configDirectory,
  readHostEntries,
} from './host-config.ts'

// Copilot 1.0.117 normalizes valid entries using fields for their transport.
const commonFields = [
  'auth',
  'deferTools',
  'disabled',
  'displayName',
  'filterMapping',
  'timeout',
  'tools',
  'type',
]

const localFields = new Set([...commonFields, 'args', 'command', 'cwd', 'env'])

const remoteFields = new Set([
  ...commonFields,
  'headers',
  'oauthClientId',
  'oauthPublicClient',
  'oauthScopes',
  'url',
])

const transportFields = new Map<unknown, ReadonlySet<string>>([
  ['local', localFields],
  ['stdio', localFields],
  ['http', remoteFields],
  ['sse', remoteFields],
])

function unsafeCopilotFields(entry: HostEntries): string[] {
  const type =
    entry.type === undefined
      ? Object.hasOwn(entry, 'command')
        ? 'local'
        : 'http'
      : entry.type

  const fields = transportFields.get(type)

  // Copilot preserves entries whose transport it does not recognize.
  return fields === undefined
    ? []
    : Object.keys(entry).filter((key) => !fields.has(key))
}

export const copilotDriver: McpDriver = {
  host: 'copilot',
  target(context) {
    const { scope, root, home, homeOverride } = context

    if (scope === 'project')
      return {
        kind: 'unsupported',
        reason:
          'Copilot CLI writes MCP entries only in user scope. Copilot CLI reads the project .mcp.json shared with Claude Code.',
        shortReason: 'Copilot CLI needs user scope.',
        sharedFile: join(root, '.mcp.json'),
      }

    const env = hostEnvironment(context)
    const fallback = join(home, '.copilot')
    const directory = copilotHome(home, homeOverride)

    const customDirectory = directory !== fallback

    const config = configDirectory(
      context,
      directory,
      customDirectory ? 'COPILOT_HOME' : undefined,
    )

    if (typeof config !== 'string') return config

    if (!customDirectory) delete env.COPILOT_HOME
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
      writer: {
        method: 'copilot',
        format: 'strict-json',
        tables: mcpServersTables,
      },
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
          unsafeFields: unsafeCopilotFields,
        })
      },
      add(name, { command, args = [], env = [] }, { signal }) {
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
