import type * as Yaml from 'yaml'
import { lineEnding } from '../../files/index.ts'

// Source positions in a parsed YAML document, and whole-line edits.

export type YamlEdit = {
  readonly start: number
  readonly end: number
  readonly text: string
}

export type ParsedYaml = {
  readonly yaml: typeof Yaml
  readonly doc: Yaml.Document.Parsed
  readonly text: string
  // Offsets of every comment, and of the first document end marker.
  readonly comments: readonly number[]
  readonly docEnd: number | undefined
}

export type Pair = Yaml.Pair<Yaml.ParsedNode, Yaml.ParsedNode | null>
export type BlockMap = Yaml.YAMLMap.Parsed

export function isBlockMap(
  yaml: typeof Yaml,
  node: Yaml.ParsedNode | null,
): node is BlockMap {
  return yaml.isMap(node) && node.flow !== true
}

export function isNullScalar(
  yaml: typeof Yaml,
  node: Yaml.ParsedNode | null,
): boolean {
  return yaml.isScalar(node) && node.value === null && node.source === ''
}

// `extensions:` with no value, or an empty flow mapping `{}`.
export function isEmptyValue(
  yaml: typeof Yaml,
  node: Yaml.ParsedNode | null,
): boolean {
  return (
    node === null ||
    isNullScalar(yaml, node) ||
    (yaml.isMap(node) && node.flow === true && node.items.length === 0)
  )
}

export function onlyPair(
  yaml: typeof Yaml,
  items: readonly Pair[],
  name: string,
): Pair | 'duplicate' | undefined {
  const matches = items.filter(
    (pair) => yaml.isScalar(pair.key) && pair.key.value === name,
  )

  return matches.length > 1 ? 'duplicate' : matches[0]
}

// -1 for a missing value.
export function nodeStart(node: Yaml.ParsedNode | null): number {
  return node?.range[0] ?? -1
}

export function nodeEnd(node: Yaml.ParsedNode | null, part: 1 | 2 = 1): number {
  return node?.range[part] ?? -1
}

export function pairEnd(pair: Pair): number {
  return Math.max(nodeEnd(pair.key), contentEnd(pair.value))
}

// The yaml library stretches the last value of a block collection over the
// comment lines that follow it, even at a lesser indent. The content ends
// with the last item.
function contentEnd(node: Yaml.ParsedNode | null): number {
  if (node === null) return -1

  const block = 'items' in node && node.flow !== true
  const last = block ? node.items.at(-1) : undefined

  if (last === undefined) return nodeEnd(node)

  return 'key' in last
    ? pairEnd(last as Pair)
    : contentEnd(last as Yaml.ParsedNode)
}

export function columnOf(text: string, index: number): number {
  return index - (text.lastIndexOf('\n', index - 1) + 1)
}

type Lines = {
  readonly start: number
  readonly end: number
  // The pair ends the file without a final line break.
  readonly final: boolean
}

// The whole lines of a pair whose key starts its line.
export function pairLines(text: string, pair: Pair): Lines | undefined {
  const keyStart = nodeStart(pair.key)
  const start = text.lastIndexOf('\n', keyStart - 1) + 1
  const line = nextLine(text, pairEnd(pair))

  if (keyStart < 0 || text.slice(start, keyStart).trim() !== '') return
  if (line === undefined) return

  return { start, end: line.at, final: line.lead !== '' }
}

// Replaces whole lines. At the end of a file without a final line break,
// the result keeps that shape.
export function lineEdit(
  text: string,
  lines: Lines,
  replacement: string,
): YamlEdit {
  if (!lines.final)
    return { start: lines.start, end: lines.end, text: replacement }

  if (replacement !== '')
    return { ...lines, text: replacement.replace(/\r?\n$/, '') }

  const start =
    text[lines.start - 2] === '\r' ? lines.start - 2 : lines.start - 1

  return { start, end: lines.end, text: '' }
}

// The start of the line after the one holding the character before `index`.
// A block mapping's range already ends at a line start. A file without a
// final line break needs one before inserted text, which `lead` carries.
export function nextLine(
  text: string,
  index: number,
): { readonly at: number; readonly lead: string } | undefined {
  if (index <= 0) return

  const newline = text.indexOf('\n', index - 1)

  if (newline === -1) return { at: text.length, lead: lineEnding(text) }

  return { at: newline + 1, lead: '' }
}

// After the last entry and any comment lines indented under it, blank
// lines between them included. Blank lines before a shallower line stay.
export function afterEntry(
  text: string,
  last: Pair | undefined,
  indent: number,
): ReturnType<typeof nextLine> {
  return pastDeeperComments(text, last && nextLine(text, pairEnd(last)), indent)
}

// Past the comment lines from `start` that are indented deeper than
// `indent`, which a remove takes with the entry above them. An add into an
// empty map goes here, so those comments stay above the new entry.
export function pastDeeperComments(
  text: string,
  start: ReturnType<typeof nextLine>,
  indent: number,
): ReturnType<typeof nextLine> {
  let end = start
  let line = end

  while (line !== undefined && line.lead === '' && line.at < text.length) {
    const close = text.indexOf('\n', line.at)
    const content = text.slice(line.at, close === -1 ? text.length : close)
    const trimmed = content.trimStart()
    const blank = trimmed === ''

    if (
      !blank &&
      (!trimmed.startsWith('#') || content.length - trimmed.length <= indent)
    )
      break

    line = nextLine(text, line.at + 1)

    if (!blank) end = line
  }

  return end
}

export function commentWithin(
  comments: readonly number[],
  start: number,
  end: number,
): boolean {
  return comments.some((offset) => offset >= start && offset < end)
}
