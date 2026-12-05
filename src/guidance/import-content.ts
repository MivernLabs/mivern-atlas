import { decodeStateText } from '../files/index.ts'
import { record } from '../json/index.ts'
import { claudeBridgeLines, scopeClaudeBridgeMarker } from './claude.ts'
import {
  bomLength,
  isLegacyGenerated,
  normalize,
  sectionLocation,
} from './sections.ts'

export type ImportFormat = 'markdown' | 'claude' | 'claude-nested' | 'cursor'
export type ImportLines = { start: number; end: number }

type ImportContent = {
  text: string
  lines: ImportLines[]
  warning?: string
}

export function importContent(
  bytes: Buffer,
  file: string,
  format: ImportFormat,
): ImportContent {
  const text = normalize(
    decodeStateText(bytes.subarray(bomLength(bytes)), file),
  )

  if (isLegacyGenerated(text)) return { text: '', lines: [] }

  const sources = text.split('\n')
  const excluded = new Set<number>()
  const managed = sectionLocation(bytes, file)

  if (managed) {
    const first = bytes
      .subarray(0, managed.start)
      .toString('latin1')
      .split('\n').length

    const last = bytes
      .subarray(0, managed.finish)
      .toString('latin1')
      .split('\n').length

    for (let line = first; line <= last; line++) excluded.add(line)
  }

  if (format === 'claude' || format === 'claude-nested') {
    // Hide managed text before looking for active Claude imports.
    const authored = sources.map((line, index) =>
      excluded.has(index + 1) ? '' : line,
    )

    for (const index of claudeBridgeLines(
      authored,
      format === 'claude-nested',
    )) {
      excluded.add(index + 1)

      if (authored[index - 1] === scopeClaudeBridgeMarker) excluded.add(index)
    }
  }

  const frontmatter =
    format === 'cursor' ? cursorMetadata(text, file) : undefined

  if (frontmatter) {
    for (let line = 1; line <= frontmatter.lines; line++) excluded.add(line)
  }

  const lines: ImportLines[] = []
  let start = 0
  let end = 0

  for (const [index, line] of sources.entries()) {
    const number = index + 1

    if (excluded.has(number)) {
      if (start) lines.push({ start, end })

      start = 0

      continue
    }

    if (!line.trim()) continue
    if (!start) start = number

    end = number
  }

  if (start) lines.push({ start, end })

  const body = lines
    .map(({ start, end }) => sources.slice(start - 1, end).join('\n'))
    .join('\n\n')

  return {
    text: body ? body + '\n' : '',
    lines,
    ...(frontmatter?.warning && { warning: frontmatter.warning }),
  }
}

function cursorMetadata(
  text: string,
  file: string,
): { lines: number; warning?: string } | undefined {
  if (!text.startsWith('---\n')) return undefined

  const closing = /^---[ \t]*$/gm
  closing.lastIndex = 4
  const end = closing.exec(text)

  const invalid = (cause?: unknown) =>
    new Error(
      `Cannot read Cursor frontmatter in ${file}. Fix the YAML between the opening and closing --- lines, then rerun atlas import.`,
      { cause },
    )

  if (!end) throw invalid()

  let metadata: unknown

  try {
    metadata = Bun.YAML.parse(text.slice(4, end.index))
  } catch (error) {
    throw invalid(error)
  }

  if (metadata != null && !record(metadata)) throw invalid()

  const lines = text.slice(0, end.index).split('\n').length

  const warning =
    metadata && Object.keys(metadata).length
      ? 'Cursor metadata stays here. The rule applies to the entire selected scope.'
      : undefined

  return { lines, ...(warning && { warning }) }
}
