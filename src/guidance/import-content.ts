import { decodeStateText } from '../files/index.ts'
import { record } from '../json/index.ts'
import { legacyRouterLines } from './legacy-router.ts'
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
  warnings: string[]
}

export function importContent(
  bytes: Buffer,
  file: string,
  format: ImportFormat,
): ImportContent {
  const text = normalize(
    decodeStateText(bytes.subarray(bomLength(bytes)), file),
  )

  if (isLegacyGenerated(text)) return { text: '', lines: [], warnings: [] }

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

  const frontmatter =
    format === 'cursor' ? cursorMetadata(text, file) : undefined

  if (frontmatter) {
    for (let line = 1; line <= frontmatter.lines; line++) excluded.add(line)
  }

  // Ignore excluded content when identifying active imports and router links.
  const authored = sources.map((line, index) =>
    excluded.has(index + 1) ? '' : line,
  )

  if (format === 'claude' || format === 'claude-nested') {
    for (const index of claudeBridgeLines(
      authored,
      format === 'claude-nested',
    )) {
      excluded.add(index + 1)

      if (authored[index - 1] === scopeClaudeBridgeMarker) excluded.add(index)
    }
  }

  const router = legacyRouterLines(authored)

  for (const index of router) excluded.add(index + 1)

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

  const warnings: string[] = []

  if (router.length) warnings.push('Atlas left out the old router link.')
  if (body && frontmatter?.warning) warnings.push(frontmatter.warning)

  return { text: body ? body + '\n' : '', lines, warnings }
}

function cursorMetadata(
  text: string,
  file: string,
): { lines: number; warning?: string } | undefined {
  const opening = /^---[ \t]*\r?\n/.exec(text)

  if (!opening) return undefined

  const closing = /^---[ \t]*(?:\r?\n|$)/gm
  closing.lastIndex = opening[0].length
  const end = closing.exec(text)

  if (!end)
    throw new Error(
      `Cannot find the closing Cursor frontmatter delimiter in ${file}. Add a closing --- line, then rerun atlas import.`,
    )

  const lines = text.slice(0, end.index).split('\n').length
  const metadata = text.slice(opening[0].length, end.index)
  const scope = 'The rule applies to the entire selected scope.'

  let value: unknown

  try {
    value = Bun.YAML.parse(metadata)
  } catch {
    // Cursor allows globs that YAML reads as aliases. Only the body is imported.
    return { lines, warning: `Atlas could not read Cursor metadata. ${scope}` }
  }

  if (value != null && !record(value))
    return { lines, warning: `Atlas could not read Cursor metadata. ${scope}` }

  return value && Object.keys(value).length
    ? {
        lines,
        warning: `Atlas keeps the Cursor metadata in the source file. ${scope}`,
      }
    : { lines }
}
