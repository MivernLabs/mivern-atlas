// Bun's CommonMark parser answers which lines are headings. NUL and the
// private-use characters that mark candidate lines never change block
// structure, so replacing them keeps markers out of raw HTML and code.
export function blockText(markdown: string): string {
  return markdown.replace(/[\0\uE000\uE001]/g, '\uFFFD')
}

const marker = /\0(\d+)\0/g

// The children of each level-2 heading outside list items and block quotes,
// in document order. Bun renders children first, so a heading leaves a
// marker that its container removes.
export function documentHeadings(markdown: string): string[] {
  const headings: string[] = []
  const unmark = (children: string) => children.replace(marker, '')

  const rendered = Bun.markdown.render(markdown, {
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

// The number of top-level blocks. Each block callback drops its children,
// so nested blocks and text leave nothing.
export function topLevelBlocks(markdown: string): number {
  const block = () => '\0'

  const rendered = Bun.markdown.render(markdown, {
    heading: block,
    paragraph: block,
    blockquote: block,
    code: block,
    list: block,
    hr: block,
    table: block,
    html: block,
    text: () => '',
  })

  return rendered.split('\0').length - 1
}
