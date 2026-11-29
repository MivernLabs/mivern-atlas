export function packIntroduction(markdown: string): {
  title: string | undefined
  description: string | null
  rules: string
} {
  const text = markdown.replace(/\r\n?/g, '\n').trim()
  const heading = /^# +([^\n]+)(?:\n|$)/.exec(text)
  const body = text.slice(heading?.[0].length ?? 0).trimStart()

  const opening =
    body.split(/\n[^\S\n]*\n|\n(?= {0,3}#{1,6}(?: |$))/, 1)[0] ?? ''

  const paragraph = /^ {0,3}(?:#{1,6}(?: |$)|```|~~~|>|[-*+] |\d+[.)] )/.test(
    opening,
  )
    ? ''
    : opening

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
