import { type McpServerSelection } from '../manifest/index.ts'
import { references } from './host-command.ts'
import { type HostEntries } from './driver.ts'
import { replaceJsonMcpEntry } from './json-config.ts'

export function sharedStdioEntry({
  command,
  args = [],
  env = [],
}: McpServerSelection): HostEntries {
  return {
    type: 'stdio',
    command,
    args,
    env: Object.fromEntries(references(env)),
  }
}

export function normalizeSharedStdioEntry(entry: HostEntries): HostEntries {
  if (!Object.hasOwn(entry, 'command')) return entry

  return { type: 'stdio', args: [], env: {}, ...entry }
}

export function replaceClaudeProjectEntry({
  root,
  file,
  name,
  value,
  installedSha256,
  signal,
}: {
  readonly root: string
  readonly file: string
  readonly name: string
  readonly value: HostEntries
  readonly installedSha256: string
  readonly signal: AbortSignal
}): void {
  replaceJsonMcpEntry({
    base: root,
    user: false,
    file,
    name,
    value,
    installedSha256,
    signal,
    format: 'strict-json',
    preserveMembers: false,
    rejectDuplicates: false,
  })
}
