export const scopeClaudeBridge = '<!-- Atlas scope bridge -->\n@AGENTS.md\n'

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

export function hasClaudeImport(markdown: string, nested: boolean): boolean {
  const active = Bun.markdown.render(markdown, {
    code: () => ' ',
    codespan: () => ' ',
    html: () => ' ',
    image: () => ' ',
    paragraph: (text) => text + '\n',
    heading: (text) => text + '\n',
  })

  const matches = active.matchAll(/(?:^|\s)@([^\s]+)/g)
  const expected = nested ? '../AGENTS.md' : 'AGENTS.md'

  return [...matches].some(
    ([, path]) => path?.replace(/^\.\//, '') === expected,
  )
}
