import { isHostId, type HostId } from '../hosts/index.ts'
import { record } from '../json/index.ts'

export type McpServerSelection = {
  readonly command: string
  readonly args?: readonly string[]
  readonly env?: readonly string[]
  readonly hosts?: readonly HostId[]
}

export type McpSelection = {
  readonly servers: Readonly<Record<string, McpServerSelection>>
}

export const mcpManifestSchema = 3

export function isMcpName(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name)
}

export function isMcpEnvName(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
}

export function isMcpCommand(command: string): boolean {
  return command.trim() !== '' && !command.includes('\0')
}

export function parseMcp(value: unknown, label: string): McpSelection {
  if (
    !record(value) ||
    Object.keys(value).length !== 1 ||
    !record(value.servers)
  )
    throw new Error(
      `Expected mcp to contain only a servers object in ${label}.`,
    )

  const servers = Object.fromEntries(
    Object.entries(value.servers).map(
      ([name, server]): [string, McpServerSelection] => {
        if (!isMcpName(name)) {
          throw new Error(
            `Invalid MCP server name ${JSON.stringify(name)} in ${label}. Start with a letter or digit. Use letters, digits, hyphens or underscores for the rest.`,
          )
        }

        return [name, parseServer(server, `${label} MCP server "${name}"`)]
      },
    ),
  )

  return { servers }
}

function parseServer(value: unknown, label: string): McpServerSelection {
  if (
    !record(value) ||
    !Object.keys(value).every((key) =>
      ['command', 'args', 'env', 'hosts'].includes(key),
    ) ||
    typeof value.command !== 'string' ||
    !isMcpCommand(value.command)
  )
    throw new Error(
      `Expected ${label} to declare a stdio command and only command, args, env or hosts fields.`,
    )

  const { command, args, env, hosts } = value

  if (
    args !== undefined &&
    (!Array.isArray(args) ||
      !args.every(
        (arg): arg is string => typeof arg === 'string' && !arg.includes('\0'),
      ))
  )
    throw new Error(
      `Expected args in ${label} to be an array of strings without NUL characters.`,
    )

  if (
    env !== undefined &&
    (!Array.isArray(env) ||
      !env.every(
        (name): name is string =>
          typeof name === 'string' && isMcpEnvName(name),
      ))
  )
    throw new Error(
      `Expected env in ${label} to list environment variable names.`,
    )

  if (hosts !== undefined && (!Array.isArray(hosts) || !hosts.every(isHostId)))
    throw new Error(
      `Expected hosts in ${label} to list Atlas host IDs. Run atlas hosts for supported IDs.`,
    )

  return {
    command,
    ...(args === undefined ? {} : { args }),
    ...(env === undefined ? {} : { env }),
    ...(hosts === undefined ? {} : { hosts }),
  }
}
