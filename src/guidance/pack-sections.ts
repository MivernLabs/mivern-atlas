// A section without a heading holds the text before the first level-2 heading.
export type PackSection = {
  readonly heading: string | undefined
  readonly text: string
}

const atxCandidate = /^ {0,3}##(?=[ \t]|$)([^\r\n]*)$/
const setextCandidate = /^ {0,3}-+[ \t]*$/

// Split at document-level level-2 headings while retaining the original
// bytes. Bun's CommonMark parser decides which lines are headings, so HTML
// blocks, code blocks, list items and block quotes end where Bun ends them.
// Block structure never depends on later lines, so a heading that the lines
// through a candidate add is a heading in the whole document.
export function packSections(markdown: string): PackSection[] {
  const lines = markdown.split('\n')
  const parsed = new Map<number, string[]>()

  const headingsThrough = (end: number) => {
    let headings = parsed.get(end)

    if (headings === undefined) {
      headings = documentHeadings(lines.slice(0, end + 1).join('\n'))
      parsed.set(end, headings)
    }

    return headings
  }

  const starts: { line: number; heading: string }[] = []

  for (const [index, raw] of lines.entries()) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    const atx = atxCandidate.exec(line)
    const setext = !atx && index > 0 && setextCandidate.test(line)

    if (!atx && !setext) continue

    const through = headingsThrough(index)

    if (through.length === headingsThrough(index - 1).length) continue

    if (atx) {
      starts.push({ line: index, heading: atxHeading(atx[1] ?? '') })

      continue
    }

    // Bun joins a setext paragraph's lines with line breaks.
    const count = through.at(-1)!.split('\n').length

    const content = lines
      .slice(index - count, index)
      .map((text) => text.replace(/\r$/, '').trim())

    starts.push({
      line: index - count,
      heading: headingText(content.join(' ')),
    })
  }

  const sections: PackSection[] = []
  let previous = 0
  let heading: string | undefined

  for (const start of starts) {
    if (start.line > previous)
      sections.push({ heading, text: joinLines(lines, previous, start.line) })

    previous = start.line
    heading = start.heading
  }

  sections.push({ heading, text: lines.slice(previous).join('\n') })

  return sections
}

// Two headings name the same section when they match after NFC, collapsed
// whitespace and case folding. Case folding follows markdown-it's link
// labels: lowercase, then uppercase.
export function sectionKey(heading: string): string {
  return heading
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase()
    .toUpperCase()
}

function joinLines(lines: readonly string[], start: number, end: number) {
  return lines.slice(start, end).join('\n') + '\n'
}

// The text of each level-2 heading outside list items and block quotes. Bun
// renders children first, so a heading leaves a marker that its container
// removes. NUL never changes block structure, so replacing it, as Bun does
// in text, keeps markers out of raw HTML and code.
function documentHeadings(markdown: string): string[] {
  const headings: string[] = []
  const marker = /\0(\d+)\0/g
  const unmark = (children: string) => children.replace(marker, '')

  const rendered = Bun.markdown.render(markdown.replaceAll('\0', '\uFFFD'), {
    heading: (children, { level }) => {
      if (level !== 2) return ''

      headings.push(children)

      return `\0${headings.length - 1}\0`
    },
    blockquote: unmark,
    listItem: unmark,
  })

  return [...rendered.matchAll(marker)].map(
    ([, index]) => headings[Number(index)]!,
  )
}

function atxHeading(content: string): string {
  return headingText(content.replace(/[ \t]+#+[ \t]*$/, ''))
}

// The heading as the pack spells it: trimmed, with backslash escapes resolved
// outside code spans. Emphasis, links and code spans keep their source text.
function headingText(source: string): string {
  const text = source.replace(/^[ \t]+|[ \t]+$/g, '')
  let result = ''
  let index = 0

  while (index < text.length) {
    const char = text[index]!

    if (char === '\\' && /^[!-/:-@[-`{-~]$/.test(text[index + 1] ?? '')) {
      result += text[index + 1]
      index += 2

      continue
    }

    if (char === '`') {
      const run = /^`+/.exec(text.slice(index))![0]
      const close = closingRun(text, index + run.length, run.length)
      const end = close === undefined ? index + run.length : close + run.length

      result += text.slice(index, end)
      index = end

      continue
    }

    result += char
    index += 1
  }

  return result
}

function closingRun(text: string, from: number, length: number) {
  const pattern = /`+/g
  pattern.lastIndex = from

  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (match[0].length === length) return match.index
  }

  return undefined
}
