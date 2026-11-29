const leadingComments = /^(?:<!--[^]*?-->\s*)+/

const blockStart =
  /^(?: {0,3})(?:#{1,6}(?:[ 	]|$)|```|~~~|>|[-*+][ 	]|\d+[.)][ 	]|<!--)/

export function packIntroduction(markdown: string): {
  title: string | undefined
  description: string | null
  rules: string
} {
  const text = markdown
    .replace(/\r\n?/g, '\n')
    .trim()
    .replace(leadingComments, '')

  const heading = /^# +([^\n]+)(?:\n|$)/.exec(text)

  const body = text
    .slice(heading?.[0].length ?? 0)
    .trimStart()
    .replace(leadingComments, '')

  const lines = body.split('\n')
  const end = lines.findIndex((line) => !line.trim() || blockStart.test(line))
  const paragraph = end === -1 ? body : lines.slice(0, end).join('\n')

  const title = heading?.[1]
  const description = descriptionText(paragraph) || descriptionText(title ?? '')

  return {
    title,
    description: description || null,
    rules: body.slice(paragraph.length).trimStart(),
  }
}

function descriptionText(text: string): string {
  return Bun.stripANSI(text)
    .replace(/[\p{Cc}\p{Cf}]/gu, (character) =>
      /\s/.test(character) ? ' ' : '',
    )
    .replace(/\s+/g, ' ')
    .trim()
}
