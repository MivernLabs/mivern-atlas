import { join } from 'node:path'
import { record } from '../json/index.ts'
import { type McpServerSelection } from '../manifest/index.ts'
import {
  normalizeSharedStdioEntry,
  sharedStdioEntry,
} from './claude-project.ts'
import { type HostEntries, type McpDriver } from './driver.ts'
import { hostCommand, hostEnvironment, references } from './host-command.ts'
import {
  configDirectory,
  selectConfigFile,
  xdgConfigHome,
} from './host-config.ts'
import { jsonFileTarget, jsonRewriteRefusal } from './json-file-driver.ts'
import { mcpServersTables, type JsonTableSelection } from './json-tables.ts'

const settingsTables: JsonTableSelection = (settings) => {
  if (!Object.hasOwn(settings, 'mcp_servers')) return mcpServersTables

  if (Object.hasOwn(settings, 'mcpServers'))
    throw new Error(
      'Muse Code settings contain both mcpServers and mcp_servers. Keep one MCP table and rerun Atlas.',
    )

  return [{ keys: ['mcp_servers'] }]
}

function stdio({
  command,
  args = [],
  env = [],
}: McpServerSelection): HostEntries {
  // Muse's general settings writer drops the explicit default transport.
  return {
    command,
    ...(args.length > 0 && { args }),
    ...(env.length > 0 && { env: Object.fromEntries(references(env)) }),
  }
}

function normalizeEntry(entry: HostEntries): HostEntries {
  if (!Object.hasOwn(entry, 'command')) return entry

  const { args, type, transport, env, ...fields } = entry
  const emptyEnv = record(env) && Object.keys(env).length === 0
  const explicitTransport = type ?? transport ?? 'stdio'

  return {
    ...fields,
    ...(explicitTransport !== 'stdio' && { type: explicitTransport }),
    ...(type !== undefined && transport !== undefined && { transport }),
    ...(env !== undefined && !emptyEnv && { env }),
    ...(args !== undefined &&
      (!Array.isArray(args) || args.length > 0) && { args }),
  }
}

export const museDriver: McpDriver = {
  host: 'muse',
  target(context) {
    const { scope, root } = context

    // The project CLI always writes at the Git root. Atlas also supports standalone projects.
    if (scope === 'project') {
      return {
        ...jsonFileTarget({
          base: root,
          file: join(root, '.mcp.json'),
          user: false,
          format: 'strict-json',
          expectedEntry: sharedStdioEntry,
        }),
        normalizeEntry: normalizeSharedStdioEntry,
      }
    }

    const xdg = xdgConfigHome(context)

    const config = configDirectory(
      context,
      join(xdg.directory, 'muse'),
      xdg.setting,
    )

    if (typeof config !== 'string') return config

    const fallback = join(config, 'settings.json')

    const file = selectConfigFile({
      base: xdg.base,
      user: true,
      fallback,
      candidates: [fallback],
      host: 'Muse Code',
    })

    if (typeof file !== 'string') return file

    const target = jsonFileTarget({
      base: xdg.base,
      file,
      user: true,
      format: 'strict-json',
      tables: settingsTables,
      expectedEntry: stdio,
    })

    const env = hostEnvironment(context)
    env.XDG_CONFIG_HOME = xdg.directory

    const { run, unavailable } = hostCommand(context, env, {
      name: 'Muse Code',
      bin: 'muse',
    })

    return {
      ...target,
      writer: { ...target.writer, method: 'muse' },
      unavailable,
      normalizeEntry,
      writeRefusal(name, entries, selection, text, table) {
        if (selection !== undefined && Object.hasOwn(entries, name))
          return target.writeRefusal?.(name, entries, selection, text, table)

        const refusal = jsonRewriteRefusal({
          entries,
          name,
          host: 'Muse Code',
          text,
        })

        return (
          refusal ??
          target.writeRefusal?.(name, entries, selection, text, table)
        )
      },
      add(name, selection, { signal }) {
        return run(
          ['mcp', 'add-json', name, JSON.stringify(stdio(selection)), '--user'],
          signal,
        )
      },
      remove(name, signal) {
        return run(['mcp', 'remove', name, '--user'], signal)
      },
    }
  },
}
