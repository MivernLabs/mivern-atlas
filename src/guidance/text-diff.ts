import { formatPatch, OMIT_HEADERS, structuredPatch } from 'diff'
import { escapeHidden } from './quote-heading.ts'

export function visiblePath(path: string): string {
  return escapeHidden(path).replace(/[\x00-\x1f\x7f-\x9f]/g, escapeControl)
}

function escapeControl(char: string): string {
  return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
}

export function unifiedDiff(
  oldFile: string,
  newFile: string,
  before: string,
  after: string,
  options: {
    context: number
    stripTrailingCr: boolean
    linesBefore?: { readonly old: number; readonly new: number } | undefined
  },
): string | undefined {
  const { context, stripTrailingCr, linesBefore } = options

  const patch = structuredPatch(
    oldFile,
    newFile,
    before,
    after,
    undefined,
    undefined,
    { context, stripTrailingCr },
  )

  if (patch.hunks.length === 0) return

  const { old = 0, new: next = 0 } = linesBefore ?? {}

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
