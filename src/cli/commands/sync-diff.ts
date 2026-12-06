import { type FileChange } from '../../files/index.ts'
import { unifiedDiff } from '../../guidance/index.ts'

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
  return unifiedDiff(oldFile, newFile, before, after, {
    context: 0,
    stripTrailingCr: true,
    linesBefore: content.linesBefore,
  })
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
