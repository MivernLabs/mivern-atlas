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

  const oldLines = lines(before)
  const newLines = lines(after)
  let start = 0
  let end = 0

  while (start < oldLines.length && oldLines[start] === newLines[start]) start++
  while (
    end < oldLines.length - start &&
    end < newLines.length - start &&
    oldLines[oldLines.length - end - 1] === newLines[newLines.length - end - 1]
  )
    end++

  const contextLines = content.context ?? 3
  const first = Math.max(0, start - contextLines)
  const lastOld = oldLines.length - end
  const lastNew = newLines.length - end
  const context = Math.min(end, contextLines)
  const oldCount = lastOld + context - first
  const newCount = lastNew + context - first

  // One hunk keeps the preview linear even for large files. Keep line
  // endings when comparing so adding a final newline remains visible.
  return [
    `--- ${action === 'create' ? '/dev/null' : file}`,
    `+++ ${action === 'delete' ? '/dev/null' : file}`,
    `@@ -${oldCount === 0 ? first : first + 1},${oldCount} +${newCount === 0 ? first : first + 1},${newCount} @@`,
    ...renderLines(' ', oldLines.slice(first, start)),
    ...renderLines('-', oldLines.slice(start, lastOld)),
    ...renderLines('+', newLines.slice(start, lastNew)),
    ...renderLines(' ', oldLines.slice(lastOld, lastOld + context)),
  ].join('\n')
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

function lines(value: string): string[] {
  return value.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

function renderLines(prefix: string, values: string[]): string[] {
  return values.flatMap((value) => [
    prefix +
      escapeHidden(value.replace(/\n$/, '')).replace(
        /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g,
        escapeControl,
      ),
    ...(value.endsWith('\n') ? [] : ['\\ No newline at end of file']),
  ])
}
