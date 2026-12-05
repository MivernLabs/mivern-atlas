export const oldRouter =
  '# Project instructions\n\nRead [Atlas guidance](.atlas/AGENTS.md) for the selected packs.\n'

export function hasLegacyLink(
  current: Buffer,
  visit?: (text: string) => void,
): boolean {
  // Section validation belongs to the guidance diagnostic.
  const authoredText = current
    .toString('latin1')
    .replace(/^<!-- atlas:begin[^\r\n]*\r?\n[\s\S]*?^<!-- atlas:end -->/gm, '')

  let linked = false

  Bun.markdown.render(authoredText, {
    link: (text, { href }) => {
      if (href === '.atlas/AGENTS.md' || href === './.atlas/AGENTS.md') {
        linked = true
        visit?.(text)
      }

      return text
    },
  })

  return linked
}

export function legacyRouterLines(authored: readonly string[]): number[] {
  const [heading, , router] = oldRouter.split('\n')
  const markdown = authored.join('\n')
  let tag = 'ATLASLEGACYROUTER'

  while (markdown.includes(tag)) tag += 'X'

  // A marker inside the link text survives Markdown parsing only for a link.
  const tagged = authored.map((line, index) => {
    if (line.trimEnd().replace('(./.atlas/', '(.atlas/') !== router) return line

    return line.replace('[Atlas guidance]', `[Atlas guidance ${tag}${index}X]`)
  })

  const lines: number[] = []
  const marker = new RegExp(`${tag}([0-9]+)X`)

  hasLegacyLink(Buffer.from(tagged.join('\n')), (text) => {
    const match = marker.exec(text)

    if (!match) return

    const index = Number(match[1])

    if (authored[index - 1] === '' && authored[index - 2] === heading)
      lines.push(index - 2, index - 1)

    lines.push(index)
  })

  return lines
}
