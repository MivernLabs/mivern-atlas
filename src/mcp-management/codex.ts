import { join } from 'node:path'
import { codexHome } from '../hosts/index.ts'
import { record } from '../json/index.ts'
import { type HostEntries, type McpDriver } from './driver.ts'
import { hostCommand, hostEnvironment } from './host-command.ts'
import {
  otherEntryRefusal,
  configDirectory,
  readHostEntries,
} from './host-config.ts'

const reason =
  'Atlas manages Codex MCP servers only in user scope and without environment references. Codex CLI stores literal environment values.'

const projectScope = { reason, shortReason: 'Codex needs user scope.' }

const unsupportedEnv = {
  reason,
  shortReason: 'Codex needs a selection without environment references.',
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

    if (scope === 'project') return { kind: 'unsupported', ...projectScope }

    const env = hostEnvironment(context)
    const fallback = join(home, '.codex')
    const directory = codexHome(home, homeOverride)

    const customDirectory = directory !== fallback

    const config = configDirectory(
      context,
      directory,
      customDirectory ? 'CODEX_HOME' : undefined,
    )

    if (typeof config !== 'string') return config

    if (!customDirectory) delete env.CODEX_HOME
    else env.CODEX_HOME = config

    const file = join(config, 'config.toml')

    const { run, unavailable } = hostCommand(context, env, {
      name: 'Codex',
      bin: 'codex',
      npm: '@openai/codex',
    })

    const read = () => readHostEntries(file, 'mcp_servers', 'toml')

    return {
      kind: 'supported',
      file,
      writer: {
        method: 'codex',
        format: 'toml',
        tables: [{ keys: ['mcp_servers'] }],
      },
      unavailable,
      unsupportedSelection(_name, selection) {
        if (selection.env?.length) return unsupportedEnv
      },
      expectedEntry({ command, args = [] }) {
        return { command, ...(args.length > 0 && { args }) }
      },
      read,
      writeRefusal(name, entries) {
        return otherEntryRefusal({
          entries,
          name,
          host: 'Codex',
          unsafeFields: unsafeCodexFields,
        })
      },
      add(name, { command, args = [] }, { signal }) {
        return run(['mcp', 'add', name, '--', command, ...args], signal)
      },
      replace: 'add',
      remove(name, signal) {
        return run(['mcp', 'remove', name], signal)
      },
    }
  },
}

const oauthFields = new Set([
  'authorization_server_issuer',
  'callback_port',
  'callback_url',
  'client_id',
  'client_secret',
  'token_endpoint_auth_method',
])

const toolFields = new Set(['approval_mode', 'output_token_limit'])

function unsafeCodexFields(entry: HostEntries): string[] {
  const unsafe = Object.keys(entry).filter((key) => !codexFields.has(key))

  if (entry.oauth !== undefined)
    unsafe.push(...unsafeTableFields(entry.oauth, oauthFields, 'oauth'))

  if (entry.tools !== undefined) {
    if (!record(entry.tools)) return [...unsafe, 'tools']

    for (const [tool, settings] of Object.entries(entry.tools))
      unsafe.push(...unsafeTableFields(settings, toolFields, 'tools.' + tool))
  }

  return unsafe
}

function unsafeTableFields(
  value: unknown,
  fields: ReadonlySet<string>,
  path: string,
): string[] {
  if (!record(value)) return [path]

  return Object.keys(value)
    .filter((key) => !fields.has(key))
    .map((key) => path + '.' + key)
}
