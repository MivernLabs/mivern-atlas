import { extname, join, resolve } from 'node:path'
import { stat, portablePath, pathValue } from '../files/index.ts'
import { record } from '../json/index.ts'
import {
  executable,
  executablePath,
  runExecutable,
  toolEnvironment,
} from '../process/index.ts'
import { type McpDriver } from './driver.ts'
import { readJsonFile } from './json-file.ts'

export const claudeDriver: McpDriver = {
  host: 'claude',
  target({ scope, root, home, homeOverride }) {
    const env = toolEnvironment()
    env.PATH = executablePath(root, env.PATH ?? '')
    env.HOME = home

    if (process.platform === 'win32') env.USERPROFILE = home
    if (homeOverride !== undefined) delete env.CLAUDE_CONFIG_DIR

    const configDir = env.CLAUDE_CONFIG_DIR

    const file =
      scope === 'project'
        ? join(root, '.mcp.json')
        : join(
            pathValue(resolve(root, configDir || home)).resolved,
            '.claude.json',
          )

    const found = executable('claude', root, env.PATH, root)

    // Windows batch shims require a command shell, which cannot forward arbitrary argv.
    const batch =
      process.platform === 'win32' &&
      found &&
      /\.(bat|cmd)$/i.test(extname(found))

    const command = batch
      ? executable('claude.exe', root, env.PATH, root)
      : found

    async function run(args: string[], signal: AbortSignal): Promise<void> {
      if (command === undefined)
        throw new Error('Claude Code CLI is unavailable.')

      signal.throwIfAborted()

      const result = await runExecutable({
        command,
        cwd: root,
        args,
        env,
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
        maxBuffer: 64 * 1024,
      })

      if (result.kind === 'ok') return

      signal.throwIfAborted()

      if (result.kind === 'timeout')
        throw new Error('Claude Code CLI timed out.')

      throw new Error(
        'Claude Code CLI failed. Check the host configuration and rerun Atlas.',
      )
    }

    return {
      kind: 'supported',
      file,
      ...(command === undefined && {
        unavailable: batch
          ? 'Install the native Claude Code executable and put it on PATH.'
          : 'Claude Code CLI is unavailable. Install claude and put it on PATH.',
      }),
      read() {
        const entry = stat(file)

        if (entry && (!entry.isFile() || entry.nlink > 1))
          throw new Error(
            `Expected a standalone config file at ${portablePath(file)}.`,
          )

        const config = readJsonFile(file)

        if (config === undefined) return {}

        if (record(config)) {
          if (!Object.hasOwn(config, 'mcpServers')) return {}
          if (record(config.mcpServers)) return config.mcpServers
        }

        throw new Error(
          `Expected an object with an optional mcpServers object in ${portablePath(file)}.`,
        )
      },
      add(name, { command, args = [], env = [] }, signal) {
        const references = [...new Set(env)].flatMap((key) => [
          '-e',
          key + '=${' + key + '}',
        ])

        // Claude's variadic --env would consume the name without an option terminator.
        return run(
          [
            'mcp',
            'add',
            '-s',
            scope,
            ...references,
            '--',
            name,
            command,
            ...args,
          ],
          signal,
        )
      },
      remove(name, signal) {
        return run(['mcp', 'remove', '-s', scope, '--', name], signal)
      },
    }
  },
}
