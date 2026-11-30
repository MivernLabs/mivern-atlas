import { type Pack } from '../catalog/index.ts'
import {
  mark,
  symbol,
  type OutputLine,
  type OutputPart,
} from '../output/index.ts'
import { terminalSymbols } from '../terminal/index.ts'

export type PackUpdate = {
  before: Pack
  after: Pack
  folder: string | undefined
}

export function packUpdateLines(updates: readonly PackUpdate[]): OutputLine[] {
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

  const title = (key: string) =>
    key.slice(key.indexOf(':') + 1).replace(/^##\s+/, '') || 'Introduction'

  for (const [key, text] of newSections) {
    if (!oldSections.has(key)) added.push(title(key))
    else if (oldSections.get(key) !== text) changed.push(title(key))
  }

  for (const key of oldSections.keys()) {
    if (!newSections.has(key)) removed.push(title(key))
  }

  return { added, removed, changed }
}

function sections(markdown: string): Map<string, string> {
  const result = new Map<string, string>()
  const occurrences = new Map<string, number>()
  let fence: string | undefined
  let key = ''
  let body: string[] = []

  for (const line of markdown.trim().split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)

    if (fence !== undefined) {
      if (marker && marker[1]!.startsWith(fence) && !marker[2]!.trim())
        fence = undefined
    } else if (marker) {
      fence = marker[1]
    } else if (/^ {0,3}##\s+\S/.test(line)) {
      if (body.length) result.set(key, body.join('\n').trim())

      const title = line.trim()
      const count = occurrences.get(title) ?? 0
      occurrences.set(title, count + 1)
      key = `${count}:${title}`
      body = []
    }

    body.push(line)
  }

  if (body.some((line) => line.trim())) result.set(key, body.join('\n').trim())

  return result
}
