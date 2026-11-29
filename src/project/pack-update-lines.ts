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

  return updates.map(({ before, after, folder }, index) => {
    const row: OutputPart[] = [
      '  ',
      ...(folder === undefined ? [] : [mark('path', folder), '/']),
      mark('pack', after.name),
      ' '.repeat(labelWidth - Bun.stringWidth(labels[index]!) + 2),
    ]

    const versionGap = ' '.repeat(
      versionWidth - Bun.stringWidth(versions[index]!) + 2,
    )

    if (before.version === after.version)
      return [...row, after.version, versionGap, mark('hint', 'current')]

    const next = after.version.split('.')

    const bump = versionBump(before.version, after.version)!
    const changed = bump === 'major' ? 0 : bump === 'minor' ? 1 : 2
    const prefix = next.slice(0, changed).join('.')
    const suffix = next.slice(changed).join('.')

    return [
      ...row,
      before.version,
      ' ',
      symbol('next'),
      ' ',
      prefix ? `${prefix}.` : '',
      bump === 'patch' ? suffix : mark(bump, suffix),
      versionGap,
      bump,
      ' '.repeat(7 - bump.length),
      ...changeSummary(before.markdown, after.markdown),
    ]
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

function changeSummary(before: string, after: string): OutputPart[] {
  const oldSections = sections(before)
  const newSections = sections(after)
  let added = 0
  let removed = 0
  let changed = 0

  for (const [key, text] of newSections) {
    if (!oldSections.has(key)) added += 1
    else if (oldSections.get(key) !== text) changed += 1
  }

  for (const key of oldSections.keys()) {
    if (!newSections.has(key)) removed += 1
  }

  const bytes = Buffer.byteLength(after) - Buffer.byteLength(before)

  const counts = [
    ...(added ? [`+${added} ${added === 1 ? 'section' : 'sections'}`] : []),
    ...(removed ? [`${removed} removed`] : []),
    ...(changed ? [`${changed} changed`] : []),
    `${bytes > 0 ? '+' : ''}${bytes.toLocaleString('en-US')} bytes`,
  ]

  return counts.flatMap((count, index) => [
    ...(index === 0 ? [] : [' ', symbol('info'), ' ']),
    mark('hint', count),
  ])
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
