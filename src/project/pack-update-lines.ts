import { type Pack } from '../catalog/index.ts'
import { packSections, sectionKey } from '../guidance/index.ts'
import {
  mark,
  symbol,
  type OutputLine,
  type OutputPart,
} from '../output/index.ts'
import { terminalSymbols } from '../terminal/index.ts'
import { disabledChangeNotes, type DisabledChange } from './toggles/index.ts'

export type PackUpdate = {
  before: Pack
  after: Pack
  folder: string | undefined
  disabled?: readonly DisabledChange[] | undefined
}

export function previewPackUpdateLines(
  updates: readonly PackUpdate[],
): OutputLine[] {
  return packUpdateLines(updates).flatMap((parts, index): OutputLine[] => {
    const { after, disabled, folder } = updates[index]!
    const notes = disabledChangeNotes(after, disabled)
    const scopeWidth = folder === undefined ? 0 : Bun.stringWidth(folder) + 1
    const indent = ' '.repeat(4 + scopeWidth)

    return [parts, ...notes.map((note) => [indent, { dimmed: note }])]
  })
}

export function packUpdateLines(
  updates: readonly PackUpdate[],
): OutputPart[][] {
  return packVersionRows(updates).map(({ parts, update, gap }) => {
    const { before, after } = update
    const bump = versionBump(before.version, after.version)

    if (bump === null) return [...parts, gap, mark('hint', 'current')]

    return [
      ...parts,
      gap,
      bump,
      ' '.repeat(7 - bump.length),
      ...packChangeSummary(before.markdown, after.markdown),
    ]
  })
}

export function packVersionRows(updates: readonly PackUpdate[]): {
  parts: readonly OutputPart[]
  version: readonly OutputPart[]
  update: PackUpdate
  gap: string
}[] {
  const arrow = terminalSymbols().next

  const labels = updates.map(({ after, folder }) =>
    folder === undefined ? after.name : `${folder}/${after.name}`,
  )

  const versions = updates.map(({ before, after }) =>
    before.version === after.version
      ? before.version
      : `${before.version} ${arrow} ${after.version}`,
  )

  const labelWidth = labels.reduce(
    (width, label) => Math.max(width, Bun.stringWidth(label)),
    0,
  )

  const versionWidth = versions.reduce(
    (width, version) => Math.max(width, Bun.stringWidth(version)),
    0,
  )

  return updates.map((update, index) => {
    const { before, after, folder } = update

    const row: OutputPart[] = [
      '  ',
      ...(folder === undefined ? [] : [mark('path', folder), '/']),
      mark('pack', after.name),
      ' '.repeat(labelWidth - Bun.stringWidth(labels[index]!) + 2),
    ]

    const gap = ' '.repeat(versionWidth - Bun.stringWidth(versions[index]!) + 2)

    const bump = versionBump(before.version, after.version)

    if (bump === null)
      return {
        parts: [...row, after.version],
        version: [after.version],
        update,
        gap,
      }

    const next = after.version.split('.')
    const changed = bump === 'major' ? 0 : bump === 'minor' ? 1 : 2
    const prefix = next.slice(0, changed).join('.')
    const suffix = next.slice(changed).join('.')

    const version = [
      before.version,
      ' ',
      symbol('next'),
      ' ',
      prefix ? `${prefix}.` : '',
      bump === 'patch' ? suffix : mark(bump, suffix),
    ]

    return { parts: [...row, ...version], version, update, gap }
  })
}

export function versionBump(
  from: string,
  to: string,
): 'major' | 'minor' | 'patch' | null {
  if (from === to) return null

  const previous = from.split('.')
  const next = to.split('.')

  if (previous[0] !== next[0]) return 'major'
  if (previous[1] !== next[1]) return 'minor'

  return 'patch'
}

export function packChangeSummary(before: string, after: string): OutputPart[] {
  const { added, removed, changed } = packSectionChanges(before, after)
  const bytes = Buffer.byteLength(after) - Buffer.byteLength(before)

  const counts = [
    ...(added.length
      ? [`+${added.length} ${added.length === 1 ? 'section' : 'sections'}`]
      : []),
    ...(removed.length ? [`${removed.length} removed`] : []),
    ...(changed.length ? [`${changed.length} changed`] : []),
    `${bytes > 0 ? '+' : ''}${bytes.toLocaleString('en-US')} bytes`,
  ]

  return counts.flatMap((count, index) => [
    ...(index === 0 ? [] : [' ', symbol('info'), ' ']),
    mark('hint', count),
  ])
}

export function packSectionChanges(
  before: string,
  after: string,
): {
  added: string[]
  removed: string[]
  changed: string[]
} {
  const oldSections = sections(before)
  const newSections = sections(after)
  const added: string[] = []
  const removed: string[] = []
  const changed: string[] = []

  for (const [key, { title, content }] of newSections) {
    if (!oldSections.has(key)) added.push(title)
    else if (oldSections.get(key)!.content !== content) changed.push(title)
  }

  for (const [key, { title }] of oldSections) {
    if (!newSections.has(key)) removed.push(title)
  }

  return { added, removed, changed }
}

// Sections match across versions by heading key and occurrence, so a
// heading that only changes case or spacing counts as changed.
function sections(
  markdown: string,
): Map<string, { title: string; content: string }> {
  const result = new Map<string, { title: string; content: string }>()
  const occurrences = new Map<string, number>()

  for (const { heading, text } of packSections(
    markdown.trim().replaceAll('\r\n', '\n'),
  )) {
    const content = text.trim()

    if (!content) continue

    if (heading === undefined) {
      result.set('', { title: 'Introduction', content })

      continue
    }

    const key = sectionKey(heading)
    const count = (occurrences.get(key) ?? 0) + 1

    occurrences.set(key, count)

    result.set(`${count}:${key}`, {
      title: heading || '(empty heading)',
      content,
    })
  }

  return result
}
