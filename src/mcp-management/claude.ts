import { extname, join, resolve } from 'node:path'
import {
  checkStateReadAccess,
  stat,
  portablePath,
  pathValue,
} from '../files/index.ts'
import { record } from '../json/index.ts'
import {
  executable,
  executablePath,
  runExecutable,
  toolEnvironment,
} from '../process/index.ts'
import { isProgrammingError } from '../errors/index.ts'
import { type McpServerSelection } from '../manifest/index.ts'
import {
  HostCommandError,
  type FailedTarget,
  type McpDriver,
} from './driver.ts'
import { readJsonFile } from './json-file.ts'

export const claudeDriver: McpDriver = {
  host: 'claude',
  target({ scope, root, home, homeOverride }) {
    const env = toolEnvironment()
    env.PATH = executablePath(root, env.PATH ?? '')
    env.HOME = home

    if (process.platform === 'win32') env.USERPROFILE = home
    if (homeOverride !== undefined) delete env.CLAUDE_CONFIG_DIR

    const setting = env.CLAUDE_CONFIG_DIR
    const config = setting ? configDirectory(root, setting) : home

    if (typeof config !== 'string') return config

    const file =
      scope === 'project'
        ? join(root, '.mcp.json')
        : join(config, '.claude.json')

    const projectRoot = scope === 'project' ? root : undefined
    const found = executable('claude', root, env.PATH, projectRoot)

    // Windows batch shims require a command shell, which cannot forward arbitrary argv.
    const batch =
      process.platform === 'win32' &&
      found &&
      /\.(bat|cmd)$/i.test(extname(found))

    const command = batch
      ? executable('claude.exe', root, env.PATH, projectRoot)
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
        // Keep up to 300 UTF-8 characters when each uses four bytes.
        stderrTail: 1200,
      })

      if (result.kind === 'ok') return

      signal.throwIfAborted()

      const excerpt =
        result.kind === 'missing'
          ? undefined
          : result.stderr
              ?.toString('utf8')
              .trim()
              .split(/\r?\n/)
              .slice(-3)
              .join(' ')
              .slice(-300)

      const detail = excerpt ? ' ' + excerpt : ''

      if (result.kind === 'timeout')
        throw new HostCommandError('Claude Code CLI timed out.' + detail)

      throw new HostCommandError(
        'Claude Code CLI failed.' +
          detail +
          ' Check the host configuration and rerun Atlas.',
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
      expectedEntry({ command, args = [], env = [] }) {
        return {
          type: 'stdio',
          command,
          args,
          env: Object.fromEntries(references(env)),
        }
      },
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
    }
  },
}

function configDirectory(root: string, setting: string): string | FailedTarget {
  const directory = resolve(root, setting)

  try {
    const resolved = pathValue(directory).resolved
    const entry = checkStateReadAccess(resolved, 'directory')

    if (entry && !entry.isDirectory()) throw new Error('Expected a directory.')

    return resolved
  } catch (error) {
    if (isProgrammingError(error)) throw error

    return {
      kind: 'failed',
      file: directory,
      reason: `Cannot use CLAUDE_CONFIG_DIR at ${portablePath(directory)}. Set it to a readable directory.`,
    }
  }
}

function references(
  env: NonNullable<McpServerSelection['env']>,
): [string, string][] {
  return [...new Set(env)].map((key) => [key, '${' + key + '}'])
}
