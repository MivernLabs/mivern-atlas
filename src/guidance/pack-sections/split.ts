import { blockText, documentHeadings, topLevelBlocks } from './bun-blocks.ts'
import { atxHeading, headingText } from './heading-text.ts'

// A section without a heading holds the text before the first level-2 heading.
export type PackSection = {
  readonly heading: string | undefined
  readonly text: string
}

type SourceLine = { readonly start: number; readonly content: string }

const atxCandidate = /^ {0,3}##(?=[ \t]|$)(.*)$/
const setextCandidate = /^ {0,3}-+[ \t]*$/
const blank = /^[ \t]*$/
const token = /\uE000(\d+)\uE001/

// Split at document-level level-2 headings and keep the original bytes, so
// the section texts join back to the input. Bun's CommonMark parser decides
// which lines are headings, so HTML blocks, code blocks, list items and block
// quotes end where Bun ends them. One parse marks every ATX candidate line
// with a token after its text, which changes no block structure. Setext
// headings, which have no token, need a prefix parse only when a stretch
// between ATX headings has more underline candidates than setext headings.
export function packSections(markdown: string): PackSection[] {
  const lines = sourceLines(markdown)
  const contents = lines.map(({ content }) => blockText(content))
  const atx = new Map<number, string>()
  const setext: number[] = []

  for (const [index, content] of contents.entries()) {
    const match = atxCandidate.exec(content)

    if (match) atx.set(index, match[1] ?? '')
    else if (index > 0 && setextCandidate.test(content)) setext.push(index)
  }

  const marked = contents
    .map((content, index) =>
      atx.has(index) ? `${content} \uE000${index}\uE001` : content,
    )
    .join('\n')

  const headingLines = classify(contents, setext, documentHeadings(marked))
  const starts: { line: number; heading: string }[] = []
  let previousEnd = -1

  for (const line of headingLines) {
    const content = atx.get(line)

    if (content !== undefined) {
      starts.push({ line, heading: atxHeading(content) })
    } else {
      const start = setextStart(contents, line, previousEnd)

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

// The source line of each document-level heading: the ATX line, or the
// underline of a setext heading. Every document-level setext heading has an
// underline candidate between the ATX headings around it.
function classify(
  contents: readonly string[],
  setext: readonly number[],
  headings: readonly string[],
): number[] {
  const result: number[] = []
  let pending = 0
  let after = -1

  const settle = (before: number) => {
    const between = setext.filter((line) => line > after && line < before)

    result.push(
      ...(pending === between.length
        ? between
        : between.filter((line) => isSetextUnderline(contents, line))),
    )

    pending = 0
  }

  for (const children of headings) {
    const match = token.exec(children)

    if (match === null) {
      pending += 1

      continue
    }

    const line = Number(match[1])

    if (pending > 0) settle(line)

    result.push(line)
    after = line
  }

  if (pending > 0) settle(contents.length)

  return result
}

function isSetextUnderline(contents: readonly string[], line: number) {
  const through = (end: number) =>
    documentHeadings(contents.slice(0, end + 1).join('\n')).length

  return through(line) > through(line - 1)
}

// The first line of the paragraph a setext underline closes. The paragraph
// has no blank line and starts after the previous heading. Within that
// window, the lines before the start hold one block fewer than the lines
// through the underline.
function setextStart(
  contents: readonly string[],
  underline: number,
  previousEnd: number,
): number {
  let low = underline - 1

  while (low > previousEnd + 1 && !blank.test(contents[low - 1]!)) low -= 1

  if (low === underline - 1) return low

  const blocks = (end: number) =>
    topLevelBlocks(contents.slice(0, end).join('\n'))

  const before = blocks(underline + 1) - 1
  let high = underline - 1

  while (low < high) {
    const middle = Math.ceil((low + high) / 2)

    if (blocks(middle) <= before) low = middle
    else high = middle - 1
  }

  return low
}
