export const rootClaudeBridge = '@AGENTS.md\n'
export const scopeClaudeBridgeMarker = '<!-- Atlas scope bridge -->'
export const scopeClaudeBridge =
  scopeClaudeBridgeMarker + '\n' + rootClaudeBridge

export function hasLegacyLink(current: Buffer): boolean {
  // Section validation belongs to the guidance diagnostic.
  const authoredText = current
    .toString('latin1')
    .replace(/^<!-- atlas:begin[^\r\n]*\r?\n[\s\S]*?^<!-- atlas:end -->/gm, '')

  let linked = false

  Bun.markdown.render(authoredText, {
    link: (text, { href }) => {
      if (href === '.atlas/AGENTS.md' || href === './.atlas/AGENTS.md')
        linked = true

      return text
    },
  })

  return linked
}

function activeClaudeMarkdown(markdown: string): string {
  return Bun.markdown.render(markdown, {
    code: () => ' ',
    codespan: () => ' ',
    html: () => ' ',
    image: () => ' ',
    paragraph: (text) => text + '\n',
    heading: (text) => text + '\n',
  })
}

export function hasClaudeImport(markdown: string, nested: boolean): boolean {
  const matches = activeClaudeMarkdown(markdown).matchAll(/(?:^|\s)@([^\s]+)/g)
  const expected = nested ? '../AGENTS.md' : 'AGENTS.md'

  return [...matches].some(
    ([, path]) => path?.replace(/^\.\//, '') === expected,
  )
}

// Markdown examples can contain the same spelling as an active Claude bridge.
export function claudeBridgeLines(
  lines: readonly string[],
  nested: boolean,
): number[] {
  let tag = 'ATLASCLAUDEBRIDGE'

  const markdown = lines.join('\n')

  while (markdown.includes(tag)) tag += 'X'

  const expected = nested ? '@../AGENTS.md' : '@AGENTS.md'

  const tagged = lines.map((line, index) => {
    const indent = /^ {0,3}@/.exec(line)
    const reference = line.trimEnd().slice(indent ? indent[0].length - 1 : 0)

    if (!indent || reference.replace(/^@\.\//, '@') !== expected) return line

    return line.replace('@', `${tag}${index}X @`)
  })

  const active = activeClaudeMarkdown(tagged.join('\n'))

  return [...active.matchAll(new RegExp(`${tag}([0-9]+)X`, 'g'))].map(
    ([, index]) => Number(index),
  )
}
