import { isDeepStrictEqual } from 'node:util'
import { lineEnding } from '../../files/index.ts'
import { record } from '../../json/index.ts'
import { type HostEntries } from '../driver.ts'
import {
  afterEntry,
  pastDeeperComments,
  type BlockMap,
  columnOf,
  commentWithin,
  isBlockMap,
  isEmptyValue,
  isNullScalar,
  lineEdit,
  nextLine,
  nodeEnd,
  nodeStart,
  onlyPair,
  pairLines,
  type ParsedYaml,
  type YamlEdit,
} from './source.ts'
import { yamlBlock } from './block.ts'

export type YamlChange = {
  readonly key: string
  readonly name: string
  readonly value: HostEntries | undefined
}

// The planned edits, `undefined` when Atlas cannot place them, or the field
// whose comment a replace would remove. `dropsKey` marks a remove that
// collapses the file to `{}`, so the table key goes with the last entry.
export type YamlPlan =
  | {
      readonly kind: 'edits'
      readonly edits: readonly YamlEdit[]
      readonly dropsKey?: true | undefined
    }
  | { readonly kind: 'commented'; readonly field: string }
  | undefined

export function planYamlEdits(
  parsed: ParsedYaml,
  { key, name, value }: YamlChange,
  previous: unknown,
): YamlPlan {
  const { yaml, doc, text, docEnd } = parsed
  const eol = lineEnding(text)

  const block = (data: unknown, indent: string, quotedKey = false) =>
    yamlBlock(yaml, data, { indent, eol, quotedKey })

  const root = doc.contents

  // serde_yaml writes an empty config as `{}`. Atlas writes the key in its
  // place and the entry on the next line, so a remove can put `{}` back and
  // keep the rest of that line. A comment inside the braces would be lost.
  if (yaml.isMap(root) && root.flow === true && root.items.length === 0) {
    if (value === undefined) return

    const [start, end] = root.range
    const line = nextLine(text, end)

    if (line === undefined || commentWithin(parsed.comments, start, end)) return

    const entry = block({ [name]: value }, '  ', true)
    const at = pastDeeperComments(text, line, 2) ?? line

    return edits([
      { start, end, text: `${key}:` },
      {
        start: at.at,
        end: at.at,
        text: at.lead === '' ? entry : at.lead + entry.slice(0, -eol.length),
      },
    ])
  }

  const empty = root === null || isNullScalar(yaml, root)
  const map = isBlockMap(yaml, root) ? root : undefined

  if (!empty && map === undefined) return

  const section = map && onlyPair(yaml, map.items, key)

  if (section === 'duplicate') return

  if (section === undefined) {
    if (value === undefined) return

    // An empty document ends at its `...` marker, if it has one.
    const end = map === undefined ? (docEnd ?? text.length) : nodeEnd(map, 2)
    const lead = end > 0 && text[end - 1] !== '\n' ? eol : ''
    const entry = block({ [name]: value }, '  ', true)

    return edits([{ start: end, end, text: `${lead}${key}:${eol}${entry}` }])
  }

  const entries = section.value
  const keyIndent = columnOf(text, nodeStart(section.key))

  if (isEmptyValue(yaml, entries)) {
    if (value === undefined) return

    const indent = ' '.repeat(keyIndent + 2)
    const entry = block({ [name]: value }, indent, true)
    const line = nextLine(text, nodeEnd(section.key))
    const range = yaml.isMap(entries) ? entries.range : undefined

    if (line === undefined) return

    if (range === undefined || range === null) {
      const at = pastDeeperComments(text, line, indent.length) ?? line

      return edits([{ start: at.at, end: at.at, text: at.lead + entry }])
    }

    // A comment inside the braces would be lost.
    if (commentWithin(parsed.comments, range[0], range[1])) return

    // `{}` on its own line: replace that line with the entry.
    if (range[0] >= line.at) {
      const own = nextLine(text, range[1])

      if (own === undefined || text.slice(line.at, range[0]).trim() !== '')
        return

      const at = pastDeeperComments(text, own, indent.length) ?? own
      const insert = { start: at.at, end: at.at, text: at.lead + entry }

      if (!commentWithin(parsed.comments, range[1], own.at)) {
        if (at.at === own.at)
          return edits([
            { start: line.at, end: own.at, text: own.lead + entry },
          ])

        return edits([{ start: line.at, end: own.at, text: '' }, insert])
      }

      // Keep a comment after `{}`: drop `{}` and the spaces after it.
      const end =
        range[1] + (/^[ \t]*/.exec(text.slice(range[1]))?.[0].length ?? 0)

      return edits([{ start: range[0], end, text: '' }, insert])
    }

    // `extensions: {}`: drop `{}` and the spaces before it.
    const start = text.slice(0, range[0]).replace(/[ \t]+$/, '').length
    const at = pastDeeperComments(text, line, indent.length) ?? line

    return edits([
      { start, end: range[1], text: '' },
      { start: at.at, end: at.at, text: at.lead + entry },
    ])
  }

  if (!isBlockMap(yaml, entries) || entries.items.length === 0) return

  const entry = onlyPair(yaml, entries.items, name)
  const first = entries.items[0]

  if (entry === 'duplicate' || first === undefined) return

  const indent = ' '.repeat(columnOf(text, nodeStart(first.key)))

  if (entry === undefined) {
    if (value === undefined) return

    const after = afterEntry(text, entries.items.at(-1), indent.length)

    if (after === undefined) return

    const added = block({ [name]: value }, indent, true)

    return edits([{ start: after.at, end: after.at, text: after.lead + added }])
  }

  const lines = pairLines(text, entry)

  if (lines === undefined) return

  if (value === undefined) {
    // A remove also takes comment lines indented under the entry.
    const after = afterEntry(text, entry, indent.length)

    if (after === undefined) return

    const removal = lineEdit(
      text,
      { start: lines.start, end: after.at, final: after.lead !== '' },
      '',
    )

    if (entries.items.length > 1) return edits([removal])

    const colon = text.indexOf(':', nodeEnd(section.key))

    // The file held only this section: put `{}` back in place of the key, as
    // serde_yaml writes an empty config, and keep the rest of the text.
    if (map?.items.length === 1)
      return {
        kind: 'edits',
        edits: [
          { start: nodeStart(section.key), end: colon + 1, text: '{}' },
          removal,
        ],
        dropsKey: true,
      }

    // Removing the last entry would leave `extensions:` as null. Goose
    // reports that as a broken setting, so write an empty mapping.

    return edits([removal, { start: colon + 1, end: colon + 1, text: ' {}' }])
  }

  if (isBlockMap(yaml, entry.value) && record(previous))
    return memberEdits(parsed, entry.value, previous, value, eol)

  if (commentWithin(parsed.comments, lines.start, lines.end))
    return { kind: 'commented', field: name }

  return edits([lineEdit(text, lines, block({ [name]: value }, indent, true))])
}

// Edits only the changed fields of an entry, so comments and key order in
// the rest of the entry stay.
function memberEdits(
  parsed: ParsedYaml,
  entry: BlockMap,
  previous: Readonly<Record<string, unknown>>,
  next: HostEntries,
  eol: string,
): YamlPlan {
  const { yaml, text, comments } = parsed
  const first = entry.items[0]

  if (first === undefined) return

  const indent = ' '.repeat(columnOf(text, nodeStart(first.key)))
  const result: YamlEdit[] = []

  for (const pair of entry.items) {
    const field = yaml.isScalar(pair.key) ? pair.key.value : undefined
    const lines = pairLines(text, pair)

    if (typeof field !== 'string' || lines === undefined) return
    if (
      Object.hasOwn(next, field) &&
      isDeepStrictEqual(previous[field], next[field])
    )
      continue

    if (commentWithin(comments, lines.start, lines.end))
      return { kind: 'commented', field }

    const replacement = Object.hasOwn(next, field)
      ? yamlBlock(yaml, { [field]: next[field] }, { indent, eol })
      : ''

    result.push(lineEdit(text, lines, replacement))
  }

  const added = Object.keys(next).filter(
    (field) => !Object.hasOwn(previous, field),
  )

  if (added.length > 0) {
    const after = afterEntry(text, entry.items.at(-1), indent.length)

    if (after === undefined) return

    const fields = Object.fromEntries(
      added.map((field) => [field, next[field]]),
    )

    const block = yamlBlock(yaml, fields, { indent, eol })

    result.push({ start: after.at, end: after.at, text: after.lead + block })
  }

  return edits(result)
}

function edits(list: readonly YamlEdit[]): YamlPlan {
  return { kind: 'edits', edits: list }
}
