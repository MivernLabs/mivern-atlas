import { mark, toned, type OutputLine } from '../output/index.ts'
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
    forget: `The entry is missing. ${actor} would drop its install record.`,
    release: `${actor} would drop the install record and leave the edited entry.`,
    released: 'Left the edited entry in place and dropped its install record.',
    installed: 'Installed.',
    updated: 'Updated.',
    removed: 'Removed.',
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

export function mcpFileChanges(
  entries: readonly McpResult[],
  installsFile: string,
): FileChange[] {
  const files = new Set<string>()

  for (const entry of entries) {
    if (!('target' in entry)) continue

    files.add(installsFile)

    if (entry.kind !== 'forget' && entry.kind !== 'release')
      files.add(entry.file)
  }

  return [...files].map(plannedWrite)
}
