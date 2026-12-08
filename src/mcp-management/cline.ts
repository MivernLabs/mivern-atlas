import { basename, dirname, join, resolve } from 'node:path'
import { inside, pathValue } from '../files/index.ts'
import { record } from '../json/index.ts'
import { mcpServersTables } from './json-tables.ts'
import { type HostEntries, type McpDriver } from './driver.ts'
import { hostCommand, hostEnvironment } from './host-command.ts'
import { configDirectory, selectConfigFile } from './host-config.ts'

import { jsonRewriteRefusal, readMcpJson } from './json-file-driver.ts'

export const clineDriver: McpDriver = {
  host: 'cline',
  target(context) {
    const { scope, root, home, homeOverride } = context

    if (scope === 'project')
      return {
        kind: 'unsupported',
        reason:
          'Cline CLI stores MCP servers in user scope. Use --scope user with Atlas.',
        shortReason: 'Cline needs user scope.',
      }

    const env = hostEnvironment(context)

    if (homeOverride !== undefined) {
      delete env.CLINE_MCP_SETTINGS_PATH
      delete env.CLINE_DATA_DIR
      delete env.CLINE_DIR
      delete env.CLINE_LOG_PATH
    }

    const data =
      env.CLINE_DATA_DIR?.trim() ||
      join(env.CLINE_DIR?.trim() || join(home, '.cline'), 'data')

    const written = resolve(
      root,
      env.CLINE_MCP_SETTINGS_PATH?.trim() ||
        join(data, 'settings', 'cline_mcp_settings.json'),
    )

    const directory = configDirectory(
      context,
      dirname(written),
      'Cline MCP settings directory',
    )

    if (typeof directory !== 'string') return directory

    const base = inside(pathValue(home).resolved, directory) ? home : directory
    const fallback = join(directory, basename(written))

    const file = selectConfigFile({
      base,
      user: true,
      candidates: [fallback],
      fallback,
      host: 'Cline',
    })

    if (typeof file !== 'string') return file

    const readSnapshot = () =>
      readMcpJson({ base, file, user: true, format: 'strict-json' })

    env.CLINE_MCP_SETTINGS_PATH = file

    const { run, unavailable } = hostCommand(context, env, {
      name: 'Cline',
      bin: 'cline',
      npm: 'cline',
    })

    return {
      kind: 'supported',
      file,
      writer: {
        method: 'cline',
        format: 'strict-json',
        tables: mcpServersTables,
      },
      unavailable,
      unsupportedSelection(_name, { env = [] }) {
        if (env.length > 0)
          return {
            reason:
              'Cline CLI does not document runtime expansion of ${VAR} in stdio environment values. Omit --env for Cline.',
            shortReason:
              'Cline needs a selection without environment references.',
          }
      },
      expectedEntry({ command, args = [] }) {
        return { transport: { type: 'stdio', command, args } }
      },
      normalizeEntry,
      read() {
        return readSnapshot().entries
      },
      readSnapshot,
      writeRefusal(name, entries, _selection, text) {
        return jsonRewriteRefusal({
          entries,
          name,
          host: 'Cline CLI',
          text,
        })
      },
      add(name, { command, args = [] }, { signal }) {
        return run(
          ['mcp', 'add', name, '--yes', '--', command, ...args],
          signal,
        )
      },
      replace: 'add',
      remove(name, signal) {
        return run(['mcp', 'remove', name], signal)
      },
    }
  },
}

function normalizeEntry({
  transport,
  disabled,
  autoApprove,
  ...entry
}: HostEntries): HostEntries {
  const { type, command, args, ...fields } =
    transport === undefined ? entry : {}

  const local =
    transport === undefined &&
    (type === undefined || type === 'stdio') &&
    Object.hasOwn(entry, 'command')
      ? { ...fields, transport: { type: 'stdio', command, args: args ?? [] } }
      : { ...entry, ...(transport !== undefined && { transport }) }

  if (
    record(local.transport) &&
    local.transport.type === 'stdio' &&
    local.transport.args === undefined
  )
    local.transport = { ...local.transport, args: [] }

  return {
    ...local,
    ...(disabled !== undefined && disabled !== false && { disabled }),
    ...(autoApprove !== undefined &&
      (!Array.isArray(autoApprove) || autoApprove.length > 0) && {
        autoApprove,
      }),
  }
}
