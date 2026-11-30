import { type Pack } from './descriptor.ts'

const leadingComments = /^(?:<!--[^]*?-->\s*)+/

const blockStart =
  /^(?: {0,3})(?:#{1,6}(?:[ 	]|$)|```|~~~|>|[-*+][ 	]|\d+[.)][ 	]|<!--)/

export function packIntroduction(markdown: string): {
  title: string | undefined
  description: string | null
  paragraph: string
  rules: string
} {
  const text = markdown.replace(/\r\n?/g, '\n').trim()
  const beforeTitle = leadingComments.exec(text)?.[0] ?? ''
  const titled = text.slice(beforeTitle.length)
  const heading = /^# +([^\n]+)(?:\n|$)/.exec(titled)

  const afterTitle = titled.slice(heading?.[0].length ?? 0).trimStart()
  const beforeIntro = leadingComments.exec(afterTitle)?.[0] ?? ''
  const body = afterTitle.slice(beforeIntro.length)

  const lines = body.split('\n')
  const end = lines.findIndex((line) => !line.trim() || blockStart.test(line))
  const paragraph = end === -1 ? body : lines.slice(0, end).join('\n')

  const title = heading?.[1]
  const description = descriptionText(paragraph) || descriptionText(title ?? '')

  return {
    title,
    description: description || null,
    paragraph,
    rules: [
      [beforeTitle.trimEnd(), beforeIntro.trimEnd()].filter(Boolean).join('\n'),
      body.slice(paragraph.length).trimStart(),
    ]
      .filter(Boolean)
      .join('\n\n'),
  }
}

export function packDescription(pack: Pack): string | null {
  return pack.description ?? packIntroduction(pack.markdown).description
}

function descriptionText(text: string): string {
  return Bun.stripANSI(text)
    .replace(/[\p{Cc}\p{Cf}]/gu, (character) =>
      /\s/.test(character) ? ' ' : '',
    )
    .replace(/\s+/g, ' ')
    .trim()
}
