import {
  documentHeadings,
  freeMarkers,
  type Markers,
  topLevelBlocks,
} from './bun-blocks.ts'
import { candidatesInGaps, type Gap } from './candidate-gaps.ts'
import { atxHeading, headingText } from './heading-text.ts'

// A section without a heading holds the text before the first level-2 heading.
export type PackSection = {
  readonly heading: string | undefined
  readonly text: string
}

type SourceLine = { readonly start: number; readonly content: string }

const atxCandidate = /^ {0,3}##(?=[ \t]|$)(.*)$/s
const setextCandidate = /^ {0,3}-+[ \t]*$/
const blank = /^[ \t]*$/

// Split at document-level level-2 headings and keep the original bytes, so
// the section texts join back to the input. Bun's CommonMark parser decides
// which lines are headings, so HTML blocks, code blocks, list items and block
// quotes end where Bun ends them. One parse marks every ATX candidate line
// with a token after its text, which changes no block structure. A heading
// closes every open block, so each further parse starts after the last
// heading and covers only the lines it must.
export function packSections(markdown: string): PackSection[] {
  const lines = sourceLines(markdown)
  const contents = lines.map(({ content }) => content)
  const markers = freeMarkers(markdown)
  const atx = new Map<number, string>()
  const setext: number[] = []

  for (const [index, content] of contents.entries()) {
    const match = atxCandidate.exec(content)

    if (match) atx.set(index, match[1] ?? '')
    else if (
      index > 0 &&
      setextCandidate.test(content) &&
      !blank.test(contents[index - 1]!)
    )
      setext.push(index)
  }

  const { open, close } = markers

  const marked = contents
    .map((content, index) =>
      atx.has(index) ? `${content} ${open}${index}${close}` : content,
    )
    .join('\n')

  const parse = { contents, markers }
  const headings = documentHeadings(marked, markers)
  const headingLines = classify(parse, setext, headings)
  const starts: { line: number; heading: string }[] = []
  let previousEnd = -1

  for (const line of headingLines) {
    const content = atx.get(line)

    if (content !== undefined) {
      starts.push({ line, heading: atxHeading(content) })
    } else {
      const start = setextStart(parse, line, previousEnd)

      const heading = contents
        .slice(start, line)
        .map((text) => text.trim())
        .join(' ')

      starts.push({ line: start, heading: headingText(heading) })
    }

    previousEnd = line
  }

  const sections: PackSection[] = []
  let previous = 0
  let heading: string | undefined

  for (const start of starts) {
    const offset = lines[start.line]!.start

    if (offset > previous)
      sections.push({ heading, text: markdown.slice(previous, offset) })

    previous = offset
    heading = start.heading
  }

  sections.push({ heading, text: markdown.slice(previous) })

  return sections
}

// Lines split at LF, CR and CRLF, as CommonMark reads line endings.
function sourceLines(markdown: string): SourceLine[] {
  const lines: SourceLine[] = []
  const ending = /\r\n|\r|\n/g
  let start = 0

  for (
    let match = ending.exec(markdown);
    match;
    match = ending.exec(markdown)
  ) {
    lines.push({ start, content: markdown.slice(start, match.index) })
    start = match.index + match[0].length
  }

  lines.push({ start, content: markdown.slice(start) })

  return lines
}

type Parse = { contents: readonly string[]; markers: Markers }

// The source line of each document-level heading: the ATX line, or the
// underline of a setext heading. Every document-level setext heading has an
// underline candidate between the ATX headings around it.
function classify(
  parse: Parse,
  setext: readonly number[],
  headings: readonly string[],
): number[] {
  const { open, close } = parse.markers
  const token = new RegExp(`${open}(\\d+)${close}`, 'u')
  const atxLines: number[] = []
  const gaps: (Gap & { count: number })[] = []
  let pending = 0
  let after = -1

  for (const children of headings) {
    const match = token.exec(children)

    if (match === null) {
      pending += 1

      continue
    }

    const line = Number(match[1])

    if (pending > 0) gaps.push({ after, before: line, count: pending })

    atxLines.push(line)
    after = line
    pending = 0
  }

  if (pending > 0)
    gaps.push({ after, before: parse.contents.length, count: pending })

  const setextLines = candidatesInGaps(setext, gaps).flatMap(
    (candidates, index) =>
      setextUnderlines(
        parse,
        candidates,
        gaps[index]!.count,
        gaps[index]!.after + 1,
      ),
  )

  return [...atxLines, ...setextLines].sort((a, b) => a - b)
}

// The underlines among candidates when count of them are setext headings.
// From each heading, a galloping search finds the next one, so a heading at
// distance d costs about log d parses of the lines between.
function setextUnderlines(
  { contents, markers }: Parse,
  candidates: readonly number[],
  count: number,
  start: number,
): number[] {
  const found: number[] = []
  let base = start
  let next = 0

  const isHeading = (index: number) =>
    documentHeadings(
      contents.slice(base, candidates[index]! + 1).join('\n'),
      markers,
    ).length > 0

  while (found.length < count) {
    if (candidates.length - next === count - found.length) {
      found.push(...candidates.slice(next))

      break
    }

    const last = candidates.length - 1
    let low = next
    let high = next

    for (let step = 1; !isHeading(high); step *= 2) {
      if (high === last) return found

      low = high + 1
      high = Math.min(last, high + step)
    }

    while (low < high) {
      const middle = Math.floor((low + high) / 2)

      if (isHeading(middle)) high = middle
      else low = middle + 1
    }

    found.push(candidates[low]!)
    base = candidates[low]! + 1
    next = low + 1
  }

  return found
}

// The first line of the paragraph a setext underline closes. The paragraph
// has no blank line and starts after the previous heading. Within that
// window, the lines before the start hold one block fewer than the lines
// through the underline.
function setextStart(
  { contents, markers }: Parse,
  underline: number,
  previousEnd: number,
): number {
  let low = underline - 1

  while (low > previousEnd + 1 && !blank.test(contents[low - 1]!)) low -= 1

  if (low === underline - 1) return low

  const blocks = (end: number) =>
    topLevelBlocks(contents.slice(previousEnd + 1, end).join('\n'), markers)

  const before = blocks(underline + 1) - 1
  let high = underline - 1

  while (low < high) {
    const middle = Math.ceil((low + high) / 2)

    if (blocks(middle) <= before) low = middle
    else high = middle - 1
  }

  return low
}
