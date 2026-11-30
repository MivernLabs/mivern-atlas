// The heading as the pack spells it: trimmed, with backslash escapes resolved
// outside code spans. Emphasis, links and code spans keep their source text.
export function headingText(source: string): string {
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

export function atxHeading(content: string): string {
  return headingText(content.replace(/[ \t]+#+[ \t]*$/, ''))
}

function closingRun(text: string, from: number, length: number) {
  const pattern = /`+/g
  pattern.lastIndex = from

  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (match[0].length === length) return match.index
  }

  return undefined
}
