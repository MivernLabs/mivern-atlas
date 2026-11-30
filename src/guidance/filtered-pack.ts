import { type KeyedSection, type PackToggles } from './pack-toggles.ts'
import { quoteHeading } from './quote-heading.ts'

// A titled section as it renders. An enabled section holds its rendered
// bytes and a disabled one its own bytes.
export type RenderedSection = KeyedSection & { readonly enabled: boolean }

// The pack without its disabled sections. Atlas removes them only when the
// kept text renders as it did in the whole pack. Otherwise it renders the
// whole pack and warns.
export type PackRemoval = {
  readonly intro: string
  readonly sections: readonly RenderedSection[]
  readonly safe: boolean
}

// Where Atlas drops sections, the text before them ends with a blank line,
// so the next kept section cannot join a paragraph or a list above it. The
// last kept text ends the pack, so it drops its trailing line endings and
// blank lines, but never a space inside a line.
export function removeSections(pack: {
  text: string
  intro: string
  sections: readonly KeyedSection[]
  disabled: ReadonlySet<number>
}): PackRemoval {
  const { intro, sections, disabled } = pack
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

  texts[kept] = texts[kept]!.replace(/(?:(?:\r\n|\r|\n)[ \t]*)+$/, '')

  const keptTexts = texts.filter(
    (_, index) => index === 0 || !disabled.has(index - 1),
  )

  return {
    intro: texts[0]!,
    sections: sections.map((section, index) => ({
      ...section,
      text: disabled.has(index) ? section.text : texts[index + 1]!,
      enabled: !disabled.has(index),
    })),
    safe: keepsRendering(pack.text, keptTexts),
  }
}

// The kept text renders as the kept parts render one after another, with a
// separator that closes every block between them, so no part joins another.
// It also renders the same without the rest of the pack, so no link
// depended on a definition in a dropped section. Rendering the whole pack
// after the kept text puts every definition in reach.
function keepsRendering(whole: string, parts: readonly string[]): boolean {
  let label = 0

  while (whole.includes(`atlas-part-${label}`)) label += 1

  const line = `<!-- atlas-part-${label} -->`
  const separator = `\n\n${line}\n\n`
  const html = (text: string) => Bun.markdown.html(text)
  const body = parts.join('')

  const [inContext] = html(body + separator + whole).split(`${line}\n`)
  const separate = html(parts.join(separator) + separator + whole)
  const pieces = separate.split(`${line}\n`)

  return (
    pieces.length === parts.length + 1 &&
    inContext === html(body) &&
    inContext === pieces.slice(0, -1).join('')
  )
}

// The sections as the pack renders them: the kept and dropped sections when
// Atlas removes some, or every section enabled.
export function renderedSections(toggles: PackToggles): {
  intro: string
  sections: readonly RenderedSection[]
} {
  const { removal, intro, sections } = toggles

  if (removal?.safe) return removal

  return {
    intro,
    sections: sections.map((section) => ({ ...section, enabled: true })),
  }
}

// One comment line after a pack's marker, with each heading quoted.
export function disabledComment(sections: readonly KeyedSection[]): string {
  const headings = sections.map(({ heading, occurrence }) => {
    const quoted = quoteHeading(heading)

    return occurrence === undefined ? quoted : `${quoted} (${occurrence})`
  })

  return `<!-- disabled: ${headings.join(', ')} -->`
}

function endWithBlankLine(text: string): string {
  if (text === '' || /\n[ \t]*\n$/.test(text)) return text

  return text.endsWith('\n') ? `${text}\n` : `${text}\n\n`
}
