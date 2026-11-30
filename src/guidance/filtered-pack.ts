import {
  type KeyedSection,
  type PackToggles,
  quoteHeading,
} from './pack-toggles.ts'

// A titled section as it renders. An enabled section holds its rendered
// bytes and a disabled one its own bytes.
export type RenderedSection = KeyedSection & { readonly enabled: boolean }

// The pack text without its disabled sections. Where Atlas drops sections,
// the text before them ends with a blank line, so the next kept section
// cannot join a paragraph or a list above it. The last kept text ends the
// pack, so it drops trailing blank lines.
export function filteredPack(toggles: PackToggles): {
  intro: string
  sections: RenderedSection[]
} {
  const { intro, sections, disabled } = toggles
  const texts = [intro, ...sections.map(({ text }) => text)]
  let kept = 0
  let dropped = false

  for (const index of sections.keys()) {
    if (disabled.has(index)) {
      dropped = true

      continue
    }

    if (dropped) texts[kept] = endWithBlankLine(texts[kept]!)

    kept = index + 1
    dropped = false
  }

  texts[kept] = texts[kept]!.trimEnd()

  return {
    intro: texts[0]!,
    sections: sections.map((section, index) => ({
      ...section,
      text: disabled.has(index) ? section.text : texts[index + 1]!,
      enabled: !disabled.has(index),
    })),
  }
}

// One comment line after a pack's marker. Each heading is a JSON string.
// Atlas replaces each "--" with a hyphen and the escape \u002d, so a heading
// cannot close the comment.
export function disabledComment(sections: readonly KeyedSection[]): string {
  const headings = sections.map(({ heading, occurrence }) => {
    const quoted = quoteHeading(heading).replaceAll('--', '-\\u002d')

    return occurrence === undefined ? quoted : `${quoted} (${occurrence})`
  })

  return `<!-- disabled: ${headings.join(', ')} -->`
}

function endWithBlankLine(text: string): string {
  if (text === '' || /\n[ \t]*\n$/.test(text)) return text

  return text.endsWith('\n') ? `${text}\n` : `${text}\n\n`
}
