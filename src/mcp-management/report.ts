import { mark, toned, type OutputLine } from '../output/index.ts'
import { type FileChange, plannedWrite } from '../files/index.ts'
import { escapeHidden } from '../guidance/index.ts'
import { visibleTerminalText } from '../terminal/index.ts'
import { type McpResult } from './apply.ts'

export function mcpResultMessage(entry: McpResult): string {
  if ('reason' in entry) {
    const labels = {
      conflict: 'Conflict.',
      edited: 'Edited entry.',
      unavailable: 'Host unavailable.',
      unsupported: 'Unsupported host or scope.',
      failed: 'MCP change refused.',
    }

    const reason = visibleTerminalText(escapeHidden(entry.reason))

    return `${labels[entry.kind]} ${reason}`
  }

  const messages = {
    add: 'Missing entry. Sync would install it.',
    replace: 'The selection changed. Sync would replace the entry.',
    remove: 'The entry is no longer selected. Sync would remove it.',
    forget: 'The entry is missing. Sync would drop its install record.',
    installed: 'Installed.',
    updated: 'Updated.',
    removed: 'Removed.',
    forgotten: 'Dropped the install record for the missing entry.',
    current: 'Up to date.',
    shared: 'Kept the entry because another selected host reads the file.',
  }

  return messages[entry.kind]
}

export function mcpResultLine(
  entry: McpResult,
  file: string | undefined,
): OutputLine {
  const message = mcpResultMessage(entry)

  const tone =
    'reason' in entry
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

    if (entry.kind !== 'forget') files.add(entry.file)
  }

  return [...files].map(plannedWrite)
}
