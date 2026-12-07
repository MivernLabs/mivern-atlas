import { join } from 'node:path'
import { writePath } from '../files/index.ts'
import { type HostId } from '../hosts/index.ts'
import { type McpServerSelection } from '../manifest/index.ts'
import { type HostEntries, type McpDriver } from './driver.ts'
import { references } from './host-command.ts'
import { configDirectory, readHostEntries } from './host-config.ts'
import {
  addJsonMcpEntry,
  removeJsonMcpEntry,
  replaceJsonMcpEntry,
} from './json-config.ts'

type EnvMode =
  | { readonly kind: 'braces' }
  | { readonly kind: 'cursor' }
  | {
      readonly kind: 'refuse'
      readonly reason: string
      readonly shortReason: string
    }

type JsonFileDriverSpec = {
  readonly host: HostId
  readonly projectDir: readonly string[]
  readonly userDir: readonly string[]
  readonly fileName: string
  readonly envMode: EnvMode
}

function jsonFileDriver({
  host,
  projectDir,
  userDir,
  fileName,
  envMode,
}: JsonFileDriverSpec): McpDriver {
  function expectedEntry({
    command,
    args = [],
    env = [],
  }: McpServerSelection): HostEntries {
    const envEntries =
      env.length === 0 || envMode.kind === 'refuse'
        ? undefined
        : envMode.kind === 'braces'
          ? Object.fromEntries(references(env))
          : Object.fromEntries(
              [...new Set(env)].map((key) => [key, '${env:' + key + '}']),
            )

    return {
      command,
      ...(args.length > 0 && { args }),
      ...(envEntries !== undefined && { env: envEntries }),
    }
  }

  return {
    host,
    target(context) {
      const { scope, root, home } = context
      const user = scope === 'user'
      const base = user ? home : root

      const directory = user
        ? configDirectory(context, join(home, ...userDir))
        : join(root, ...projectDir)

      if (typeof directory !== 'string') return directory

      const file = join(directory, fileName)

      return {
        kind: 'supported',
        file,
        ...(envMode.kind === 'refuse' && {
          unsupportedSelection(_name: string, selection: McpServerSelection) {
            if (selection.env?.length)
              return {
                reason: envMode.reason,
                shortReason: envMode.shortReason,
              }
          },
        }),
        expectedEntry,
        read() {
          writePath(base, file, user)

          return readHostEntries(file, 'mcpServers', 'JSON with comments')
        },
        add(name, selection, { signal }) {
          addJsonMcpEntry({
            base,
            user,
            file,
            name,
            value: expectedEntry(selection),
            signal,
          })

          return Promise.resolve()
        },
        replace(name, selection, { signal, installedSha256 }) {
          replaceJsonMcpEntry({
            base,
            user,
            file,
            name,
            value: expectedEntry(selection),
            installedSha256,
            signal,
          })
        },
        remove(name, signal) {
          removeJsonMcpEntry({ base, user, file, name, signal })

          return Promise.resolve()
        },
      }
    },
  }
}

export const cursorDriver = jsonFileDriver({
  host: 'cursor',
  projectDir: ['.cursor'],
  userDir: ['.cursor'],
  fileName: 'mcp.json',
  envMode: { kind: 'cursor' },
})

export const kiroDriver = jsonFileDriver({
  host: 'kiro',
  projectDir: ['.kiro', 'settings'],
  userDir: ['.kiro', 'settings'],
  fileName: 'mcp.json',
  envMode: { kind: 'braces' },
})

export const junieDriver = jsonFileDriver({
  host: 'junie',
  projectDir: ['.junie', 'mcp'],
  userDir: ['.junie', 'mcp'],
  fileName: 'mcp.json',
  envMode: {
    kind: 'refuse',
    reason:
      'Atlas manages Junie MCP servers only without environment references. Junie does not document environment variable expansion in mcp.json.',
    shortReason: 'Junie needs a selection without environment references.',
  },
})

export const antigravityDriver = jsonFileDriver({
  host: 'antigravity',
  projectDir: ['.agents'],
  userDir: ['.gemini', 'config'],
  fileName: 'mcp_config.json',
  envMode: {
    kind: 'refuse',
    reason:
      'Atlas manages Antigravity MCP servers only without environment references. Antigravity does not expand environment variables in mcp_config.json.',
    shortReason:
      'Antigravity needs a selection without environment references.',
  },
})
