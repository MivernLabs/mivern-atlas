// Bun's CommonMark parser answers which lines are headings. Atlas marks
// lines and headings with private-use characters that the pack holds neither
// as text nor as numeric character references, so pack text cannot collide
// with a marker.
export type Markers = { open: string; close: string; heading: string }

export function freeMarkers(markdown: string): Markers {
  const referenced = new Set<number>()

  for (const [, decimal, hex] of markdown.matchAll(
    /&#(?:([0-9]{1,7})|[xX]([0-9a-fA-F]{1,6}));/g,
  ))
    referenced.add(decimal === undefined ? parseInt(hex!, 16) : Number(decimal))

  const free: string[] = []

  for (let point = 0xe000; free.length < 3; point += 1) {
    if (point === 0xf900) point = 0xf0000

    const char = String.fromCodePoint(point)

    if (!referenced.has(point) && !markdown.includes(char)) free.push(char)
  }

  const [open, close, heading] = free as [string, string, string]

  return { open, close, heading }
}

// The children of each level-2 heading outside list items and block quotes,
// in document order. Bun renders children first, so a heading leaves a
// marker that its container removes.
export function documentHeadings(
  markdown: string,
  { heading: mark }: Markers,
): string[] {
  const headings: string[] = []
  const marker = new RegExp(`${mark}(\\d+)${mark}`, 'gu')
  const unmark = (children: string) => children.replace(marker, '')

  const rendered = Bun.markdown.render(markdown, {
    heading: (children, { level }) => {
      if (level !== 2) return ''

      headings.push(children)

      return `${mark}${headings.length - 1}${mark}`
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
export function topLevelBlocks(
  markdown: string,
  { heading: mark }: Markers,
): number {
  const block = () => mark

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

  return rendered.split(mark).length - 1
}
