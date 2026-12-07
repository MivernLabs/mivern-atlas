import { lstatSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isProgrammingError } from '../errors/index.ts'
import {
  portablePath,
  readStateText,
  stat,
  tryPhysicalPath,
} from '../files/index.ts'
import { record } from '../json/index.ts'
import {
  type DriverContext,
  type FailedTarget,
  type McpDriver,
  type McpWarning,
} from './driver.ts'
import { hostCommand, hostEnvironment } from './host-command.ts'
import { configDirectory, platformConfigHome } from './host-config.ts'
import { readMcpJson } from './json-file-driver.ts'
import { parseJsonText } from './json-file.ts'
import { mcpServersTables } from './json-tables.ts'

const format = 'jsonc'

// Devin does not document reference expansion for stdio env values, and
// Devin CLI 3000.15.14 passed ${VAR} and ${env:VAR} to the server unexpanded.
const unsupportedEnv = {
  reason:
    'Devin does not document environment reference expansion for stdio env values, and Devin CLI 3000.15.14 passed them to the server unexpanded. Atlas refuses Devin selections with environment references.',
  shortReason: 'Devin needs a selection without environment references.',
}

// Devin may find %APPDATA% through the Windows known-folder API and ignore
// the variable Atlas sets, so a write could reach the real profile.
const windowsHome = {
  reason:
    'Atlas does not manage Devin in user scope with --home on Windows. Devin may ignore the selected home and edit the real %APPDATA% config.',
  shortReason: 'Devin needs user scope without --home on Windows.',
}

// Devin CLI 3000.15.14 edits the .devin folder at the nearest folder with a
// .git file or folder or a .jj folder, and falls back to its working folder.
// The probe confirmed only those forms, so at the project root Atlas stops
// only on them. Above the root, any .git or .jj entry, a link included,
// could be a marker, so Atlas refuses. An unreadable entry also refuses.
function devinProjectRoot(root: string): string | FailedTarget {
  for (let folder = root; ; folder = dirname(folder)) {
    for (const marker of ['.git', '.jj']) {
      const path = join(folder, marker)
      let entry: ReturnType<typeof lstatSync> | undefined

      try {
        entry = lstatSync(path, { throwIfNoEntry: false })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOTDIR')
          return {
            kind: 'failed',
            file: path,
            reason: `Cannot check ${portablePath(path)}, which decides where Devin CLI writes project MCP servers. Make it readable and rerun Atlas.`,
          }
      }

      if (entry === undefined) continue

      const confirmed =
        marker === '.git'
          ? entry.isFile() || entry.isDirectory()
          : entry.isDirectory()

      if (folder !== root || confirmed) return folder
    }

    if (dirname(folder) === folder) return root
  }
}

// Devin reads mcp_config.local.json over the project file. A warning never
// fails the run, so a local file Atlas cannot read is reported as one.
function localOverride(file: string, name: string): McpWarning[] {
  const local = join(dirname(file), 'mcp_config.local.json')

  if (!stat(local)) return []

  let parsed: unknown

  try {
    parsed = parseJsonText(readStateText(local) ?? '{}', format)
  } catch (error) {
    if (isProgrammingError(error)) throw error

    return [
      {
        file: local,
        message: (shown) =>
          `Devin reads ${shown}, which Atlas cannot read, over the entry Atlas manages.`,
      },
    ]
  }

  const servers = record(parsed) ? parsed.mcpServers : undefined

  if (!record(servers) || !Object.hasOwn(servers, name)) return []

  return [
    {
      file: local,
      message: (shown) =>
        `Devin reads mcpServers.${name} in ${shown} instead of the entry Atlas manages.`,
    },
  ]
}

function userFolders(
  context: DriverContext,
): { readonly config: string; readonly base: string } | FailedTarget {
  const base = platformConfigHome(context, { xdgOnMac: true })

  const config = configDirectory(
    context,
    join(base.path, 'devin'),
    base.variable,
  )

  return typeof config === 'string' ? { config, base: base.path } : config
}

// Devin Desktop runs its local agent on the Devin CLI harness, so the CLI
// writes the files Devin Desktop reads. Devin CLI 3000.15.14 edits them in
// place and keeps comments, other entries and duplicate keys elsewhere.
export const devinDriver: McpDriver = {
  host: 'devin',
  target(context) {
    const { scope, root, homeOverride } = context
    const user = scope === 'user'
    const env = hostEnvironment(context)

    const variable =
      process.platform === 'win32' ? 'APPDATA' : 'XDG_CONFIG_HOME'

    let config = join(root, '.devin')

    if (user && process.platform === 'win32' && homeOverride !== undefined)
      return { kind: 'unsupported', ...windowsHome }

    if (!user) {
      const cliRoot = devinProjectRoot(root)

      if (typeof cliRoot !== 'string') return cliRoot

      if (cliRoot !== root)
        return {
          kind: 'unsupported',
          reason: `Devin CLI edits ${portablePath(join(cliRoot, '.devin', 'mcp_config.json'))} at the repository root, not the Atlas project. Run Atlas from ${portablePath(cliRoot)} to manage Devin in project scope.`,
          shortReason: 'Devin edits the repository root, not this project.',
        }
    }

    if (user) {
      const folders = userFolders(context)

      if ('kind' in folders) return folders

      config = folders.config

      // Pass the folder as Atlas found it, so the CLI follows the same links.
      env[variable] = folders.base
    }

    const file = join(config, 'mcp_config.json')

    const { run, unavailable } = hostCommand(context, env, {
      name: 'Devin',
      bin: 'devin',
    })

    // Refuse before the CLI runs if a link changed and the CLI would reach
    // another file, or none.
    const checkedRun = (args: readonly string[], signal: AbortSignal) => {
      const childBase = env[variable]

      if (
        user &&
        (childBase === undefined ||
          tryPhysicalPath(join(childBase, 'devin')) !== config)
      )
        throw new Error(
          `Devin would edit a different file than ${portablePath(file)}. Replace the link in the config folder path and rerun Atlas.`,
        )

      return run([...args], signal)
    }

    const readSnapshot = () =>
      readMcpJson({
        base: user ? config : root,
        user,
        file,
        format,
        tables: mcpServersTables,
        warnings: user
          ? undefined
          : () => (name: string) => localOverride(file, name),
      })

    return {
      kind: 'supported',
      file,
      writer: { method: 'devin', format, tables: mcpServersTables },
      unavailable,
      unsupportedSelection(_name, { env = [] }) {
        if (env.length > 0) return unsupportedEnv
      },
      expectedEntry({ command, args = [] }) {
        return { command, ...(args.length > 0 && { args }), transport: 'stdio' }
      },
      read() {
        return readSnapshot().entries
      },
      readSnapshot,
      add(name, { command, args = [] }, { signal }) {
        return checkedRun(
          ['mcp', 'add', '-s', scope, name, '--', command, ...args],
          signal,
        )
      },
      replace: 'add',
      remove(name, signal) {
        return checkedRun(['mcp', 'remove', '-s', scope, name], signal)
      },
    }
  },
}
