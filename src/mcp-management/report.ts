import { mark, quantity, toned, type OutputLine } from '../output/index.ts'
import { type HostId, type Scope } from '../hosts/index.ts'
import { type FileChange, plannedWrite } from '../files/index.ts'
import { escapeHidden } from '../guidance/index.ts'
import { visibleTerminalText } from '../terminal/index.ts'
import { type McpResult } from './apply.ts'
import { isIssue } from './plan.ts'

export type McpCommand = 'sync' | 'mcp add' | 'mcp remove'

export function mcpResultMessage(
  entry: McpResult,
  command: McpCommand,
): string {
  const actor = command === 'sync' ? 'Sync' : `atlas ${command}`

  if ('reason' in entry) {
    const labels = {
      conflict: 'Conflict.',
      edited: 'Edited entry.',
      unavailable: 'Host unavailable.',
      unsupported: 'Unsupported host or scope.',
      failed: 'MCP change refused.',
      'host-failed': 'Host failed.',
      skipped: 'Skipped default host.',
    }

    const reason = visibleTerminalText(escapeHidden(entry.reason))

    return `${labels[entry.kind]} ${reason}`
  }

  const messages = {
    add: `Missing entry. ${actor} would install it.`,
    replace: `The selection changed. ${actor} would replace the entry.`,
    remove: `The entry is no longer selected. ${actor} would remove it.`,
    record: `The entry is up to date. ${actor} would update its install record.`,
    forget: `The entry is missing. ${actor} would drop its install record.`,
    release: `${actor} would drop the install record and leave the edited entry.`,
    released: 'Left the edited entry in place and dropped its install record.',
    installed: 'Installed.',
    updated: 'Updated.',
    removed: 'Removed.',
    recorded: 'Up to date. Updated its install record.',
    forgotten: 'Dropped the install record for the missing entry.',
    current: 'Up to date.',
    unowned: 'Up to date. Atlas has no local ownership record.',
    shared: 'Kept the entry because another selected host reads the file.',
  }

  return messages[entry.kind]
}

export function mcpResultLine(
  entry: McpResult,
  file: string | undefined,
  message: string,
): OutputLine {
  const tone = isIssue(entry)
    ? 'error'
    : entry.kind === 'installed' ||
        entry.kind === 'updated' ||
        entry.kind === 'removed'
      ? 'success'
      : 'info'

  return toned(tone, [
    'MCP ',
    entry.name,
    ` (${entry.host})  `,
    ...(file === undefined
      ? []
      : [mark('path', visibleTerminalText(escapeHidden(file))), '  ']),
    message,
  ])
}

export function mcpWarningLine(entry: McpResult, warning: string): OutputLine {
  return toned('warning', [
    'MCP ',
    entry.name,
    ` (${entry.host})  Warning. `,
    visibleTerminalText(escapeHidden(warning)),
  ])
}

export type McpSkippedGroup = {
  readonly name: string
  readonly message: string
}

export function mcpSkippedGroups(
  scope: Scope,
  entries: readonly McpResult[],
): McpSkippedGroup[] {
  const groups = new Map<string, { hosts: HostId[]; reasons: Set<string> }>()

  for (const entry of entries) {
    if (entry.kind !== 'skipped') continue

    const group = groups.get(entry.name) ?? {
      hosts: [],
      reasons: new Set<string>(),
    }

    group.hosts.push(entry.host)

    if (entry.shortReason !== undefined) group.reasons.add(entry.shortReason)

    groups.set(entry.name, group)
  }

  return [...groups].map(([name, { hosts, reasons }]) => ({
    name,
    message: [
      `Skipped ${quantity(hosts.length, 'default host')} in ${scope} scope: ${hosts.join(', ')}.`,
      ...reasons,
    ].join(' '),
  }))
}

export function mcpFileChanges(
  entries: readonly McpResult[],
  installsFile: string,
): FileChange[] {
  const files = new Set<string>()

  for (const entry of entries) {
    if (entry.kind === 'skipped' && entry.deferredDefaultRemoval !== undefined)
      files.add(installsFile)

    if (!('target' in entry)) continue

    files.add(installsFile)

    if (
      entry.kind !== 'forget' &&
      entry.kind !== 'release' &&
      entry.kind !== 'record'
    )
      files.add(entry.file)
  }

  return [...files].map(plannedWrite)
}
