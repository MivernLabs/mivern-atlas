import { join } from 'node:path'
import { codexHome } from '../hosts/index.ts'
import { type McpDriver } from './driver.ts'
import { hostCommand, hostEnvironment } from './host-command.ts'
import {
  checkOtherEntries,
  configDirectory,
  readHostEntries,
} from './host-config.ts'

const unsupported = {
  reason:
    'Codex supports MCP management only in user scope and without environment references. Its MCP CLI stores literal environment values.',
  shortReason: 'Codex needs user scope and no environment references.',
}

// Codex 0.170 rewrites the whole table and drops fields its CLI cannot deserialize.
const codexFields = new Set([
  'args',
  'auth',
  'bearer_token_env_var',
  'command',
  'cwd',
  'default_tools_approval_mode',
  'disabled_tools',
  'enabled',
  'enabled_tools',
  'env',
  'env_http_headers',
  'env_vars',
  'environment_id',
  'http_headers',
  'http_headers_helper',
  'oauth',
  'oauth_resource',
  'omit_tools_from',
  'required',
  'scopes',
  'startup_readiness',
  'startup_timeout_ms',
  'startup_timeout_sec',
  'supports_parallel_tool_calls',
  'tool_input_schema_max_bytes',
  'tool_timeout_sec',
  'tools',
  'url',
])

export const codexDriver: McpDriver = {
  host: 'codex',
  target(context) {
    const { scope, home, homeOverride } = context

    if (scope === 'project') return { kind: 'unsupported', ...unsupported }

    const env = hostEnvironment(context)
    const fallback = join(home, '.codex')
    const directory = codexHome(home, homeOverride)
    const config = configDirectory(context, directory, 'CODEX_HOME')

    if (typeof config !== 'string') return config

    if (directory === fallback) delete env.CODEX_HOME
    else env.CODEX_HOME = config

    const file = join(config, 'config.toml')

    const { run, unavailable } = hostCommand(context, env, {
      name: 'Codex',
      bin: 'codex',
      npm: '@openai/codex',
    })

    const read = () => readHostEntries(file, 'mcp_servers', 'TOML')

    function change(
      action: 'add' | 'remove',
      name: string,
      args: readonly string[],
      signal: AbortSignal,
    ): Promise<void> {
      checkOtherEntries({
        entries: read(),
        name,
        fields: codexFields,
        host: 'Codex',
      })

      return run(['mcp', action, name, ...args], signal)
    }

    return {
      kind: 'supported',
      file,
      unavailable,
      unsupportedSelection(name, selection) {
        if (selection.env?.length) return unsupported

        if (name === 'constructor')
          return {
            reason:
              'Atlas cannot safely read the name "constructor" in every Codex TOML form. Choose another server name.',
          }
      },
      expectedEntry({ command, args = [] }) {
        return { command, ...(args.length > 0 && { args }) }
      },
      read,
      add(name, { command, args = [] }, signal) {
        return change('add', name, ['--', command, ...args], signal)
      },
      remove(name, signal) {
        return change('remove', name, [], signal)
      },
    }
  },
}
