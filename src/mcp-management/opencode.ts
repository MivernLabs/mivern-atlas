import { join } from 'node:path'
import { portablePath } from '../files/index.ts'
import { record } from '../json/index.ts'
import { type McpDriver } from './driver.ts'
import {
  configDirectory,
  selectConfigFile,
  xdgConfigHome,
} from './host-config.ts'
import { jsonFileTarget } from './json-file-driver.ts'

const nativeKeys = new Set(['servers', 'timeout'])

export const openCodeDriver: McpDriver = {
  host: 'opencode',
  target(context) {
    const user = context.scope === 'user'
    const xdg = xdgConfigHome(context)
    const base = user ? xdg.base : context.root

    const directory = user
      ? configDirectory(context, join(xdg.directory, 'opencode'), xdg.setting)
      : base

    if (typeof directory !== 'string') return directory

    const dirs = user ? [directory] : [join(base, '.opencode'), base]

    const candidates = dirs.flatMap((dir) => [
      join(dir, 'opencode.jsonc'),
      join(dir, 'opencode.json'),
    ])

    const file = selectConfigFile({
      base,
      user,
      candidates,
      fallback: join(directory, 'opencode.jsonc'),
      host: 'OpenCode',
    })

    if (typeof file !== 'string') return file

    const target = jsonFileTarget({
      base,
      user,
      file,
      format: 'jsonc',
      tables(config) {
        const mcp = config.mcp

        if (record(mcp)) {
          const { servers, timeout } = mcp

          // OpenCode v2.4.3 distinguishes the native map from a direct legacy entry.
          // https://github.com/anomalyco/opencode/blob/v2.4.3/packages/core/src/config/normalize.ts#L289-L312
          if (legacyServer(servers))
            throw new Error(
              `OpenCode has a legacy MCP server named "servers" in ${portablePath(file)}. Rename that entry or move it into the mcp.servers table before rerunning Atlas.`,
            )

          const nativeServers = Object.hasOwn(mcp, 'servers')

          const nativeTimeout =
            Object.hasOwn(mcp, 'timeout') && !legacyServer(timeout)

          if (nativeServers || nativeTimeout)
            return [
              { keys: ['mcp'], exclude: nativeKeys },
              { keys: ['mcp', 'servers'] },
            ]
        }

        // The documented V2 migration path also reads V1 MCP entries.
        return [{ keys: ['mcp'] }]
      },
      expectedEntry({ command, args = [] }) {
        return { type: 'local', command: [command, ...args] }
      },
    })

    return {
      ...target,
      writeRefusal(name, entries, selection, text, table) {
        if (name === 'servers' && table?.length !== 2)
          return `OpenCode reserves the server name "servers" for its nested MCP table. Choose another name for ${portablePath(file)} or use the nested table in that file.`

        return target.writeRefusal?.(name, entries, selection, text, table)
      },
      normalizeEntry({ enabled, disabled, ...entry }) {
        return {
          ...entry,
          ...(enabled !== undefined && enabled !== true && { enabled }),
          ...(disabled !== undefined && disabled !== false && { disabled }),
        }
      },
      unsupportedSelection(_name, { env = [] }) {
        if (env.length > 0)
          return {
            reason:
              'OpenCode expands {env:NAME} in configuration. It does not expand ${VAR} for stdio servers. Omit --env for OpenCode.',
            shortReason:
              'OpenCode needs a selection without environment references.',
          }
      },
    }
  },
}

function legacyServer(value: unknown): boolean {
  return (
    record(value) &&
    (value.type === 'local' ||
      value.type === 'remote' ||
      (!Object.hasOwn(value, 'type') && typeof value.enabled === 'boolean'))
  )
}
