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
  readonly openBlock: boolean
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

  const safety = keepsRendering({
    whole: pack.text,
    parts: keptTexts,
    dropped: sections
      .filter((_, index) => disabled.has(index))
      .map(({ text }) => text)
      .join(''),
  })

  return {
    intro: texts[0]!,
    sections: sections.map((section, index) => ({
      ...section,
      text: disabled.has(index) ? section.text : texts[index + 1]!,
      enabled: !disabled.has(index),
    })),
    ...safety,
  }
}

// The kept text renders as the kept parts render one after another, with a
// separator that closes every block between them, so no part joins another.
// It renders the same with every link definition of the pack in reach, so
// no kept link loses a definition. It also renders the same after the
// dropped sections, so no kept link took its target from a dropped
// definition: the first definition of a label wins. A dropped section that
// swallows the separator, such as an open fence, makes the check fail, and
// the pack renders whole.
function keepsRendering(pack: {
  whole: string
  parts: readonly string[]
  dropped: string
}): Pick<PackRemoval, 'safe' | 'openBlock'> {
  const { whole, parts, dropped } = pack
  let label = 0

  while (whole.includes(`atlas-part-${label}`)) label += 1

  // A heading swallowed by an open block does not produce its rendered tag.
  const marker = `atlas-part-${label}`
  const separator = `\n\n###### ${marker}\n\n`
  const line = `<h6>${marker}</h6>\n`
  const html = (text: string) => Bun.markdown.html(text)
  const body = parts.join('')
  const own = html(body)

  const [withDefinitions] = html(body + separator + whole).split(line)
  const separate = html(parts.join(separator) + separator + whole)
  const pieces = separate.split(line)
  const afterDropped = html(dropped + separator + body).split(line)

  const openBlock = pieces.length < parts.length + 1 || afterDropped.length < 2

  return {
    openBlock,
    safe:
      pieces.length === parts.length + 1 &&
      withDefinitions === own &&
      withDefinitions === pieces.slice(0, -1).join('') &&
      afterDropped.length === 2 &&
      afterDropped[1] === own,
  }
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
