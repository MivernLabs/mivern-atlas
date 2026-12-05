import { formatPatch, OMIT_HEADERS, structuredPatch } from 'diff'
import { type FileChange } from '../../files/index.ts'
import { escapeHidden } from '../../guidance/index.ts'

export function visiblePath(path: string): string {
  return escapeHidden(path).replace(/[\x00-\x1f\x7f-\x9f]/g, escapeControl)
}

function escapeControl(char: string): string {
  return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
}

export function textDiff(
  file: string,
  { action, content }: FileChange,
): string | undefined {
  if (!content) return

  const before = text(content.before)
  const after = text(content.after)

  if (before === undefined || after === undefined || before === after) return

  const oldFile = action === 'create' ? '/dev/null' : file
  const newFile = action === 'delete' ? '/dev/null' : file

  // Compare owned text with zero context and number hunks in the full files.
  // Strip CRLF as a line ending while preserving any carriage returns in text.
  const patch = structuredPatch(
    oldFile,
    newFile,
    before,
    after,
    undefined,
    undefined,
    { context: 0, stripTrailingCr: true },
  )

  if (patch.hunks.length === 0) return

  const { old = 0, new: next = 0 } = content.linesBefore ?? {}

  for (const hunk of patch.hunks) {
    hunk.oldStart += old
    hunk.newStart += next

    hunk.lines = hunk.lines.map((line) =>
      escapeHidden(line).replace(
        /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g,
        escapeControl,
      ),
    )
  }

  const body = formatPatch(patch, OMIT_HEADERS)

  return `--- ${oldFile}\n+++ ${newFile}\n${body.slice(0, -1)}`
}

function text(bytes: string | Uint8Array | undefined): string | undefined {
  try {
    const decoded =
      typeof bytes === 'string'
        ? bytes
        : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
            bytes,
          )

    if (!decoded.includes('\0')) return decoded
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
  }
}
