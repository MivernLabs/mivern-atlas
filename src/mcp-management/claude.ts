import { join } from 'node:path'
import { mcpServersTables } from './json-tables.ts'
import { type McpDriver } from './driver.ts'
import { hostCommand, hostEnvironment, references } from './host-command.ts'
import { configDirectory, readHostEntries } from './host-config.ts'
import {
  normalizeSharedStdioEntry,
  replaceClaudeProjectEntry,
  sharedStdioEntry,
} from './claude-project.ts'

export const claudeDriver: McpDriver = {
  host: 'claude',
  target(context) {
    const { scope, root, home, homeOverride } = context
    const env = hostEnvironment(context)

    if (homeOverride !== undefined) delete env.CLAUDE_CONFIG_DIR

    const setting = env.CLAUDE_CONFIG_DIR

    const config = setting
      ? configDirectory(context, setting, 'CLAUDE_CONFIG_DIR')
      : home

    if (typeof config !== 'string') return config

    const file =
      scope === 'project'
        ? join(root, '.mcp.json')
        : join(config, '.claude.json')

    const { run, unavailable } = hostCommand(context, env, {
      name: 'Claude Code',
      bin: 'claude',
    })

    return {
      kind: 'supported',
      file,
      writer: {
        method: 'claude',
        format: 'strict-json',
        tables: mcpServersTables,
      },
      unavailable,
      expectedEntry: sharedStdioEntry,
      read() {
        return readHostEntries(file, 'mcpServers')
      },
      add(name, { command, args = [], env = [] }, { signal }) {
        const envArgs = references(env).flatMap(([key, value]) => [
          '-e',
          key + '=' + value,
        ])

        // Claude's variadic --env would consume the name without an option terminator.
        return run(
          ['mcp', 'add', '-s', scope, ...envArgs, '--', name, command, ...args],
          signal,
        )
      },
      remove(name, signal) {
        return run(['mcp', 'remove', '-s', scope, '--', name], signal)
      },
      ...(scope === 'project' && {
        normalizeEntry: normalizeSharedStdioEntry,
        replace(name, selection, { signal, installedSha256 }) {
          replaceClaudeProjectEntry({
            root,
            file,
            name,
            value: sharedStdioEntry(selection),
            installedSha256,
            signal,
          })
        },
      }),
    }
  },
}
