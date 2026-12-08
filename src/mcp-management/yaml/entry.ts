import { isDeepStrictEqual } from 'node:util'
import type * as Yaml from 'yaml'
import {
  createFile,
  decodeStateText,
  portablePath,
  writePath,
} from '../../files/index.ts'
import { record } from '../../json/index.ts'
import { entryChangedDuringSync, type HostEntries } from '../driver.ts'
import { entryHash } from '../installs.ts'
import { readStandaloneBytes } from '../json-file.ts'
import { publishOverSameBytes } from '../json-publish.ts'
import { planYamlEdits, type YamlChange } from './edits.ts'
import { type ParsedYaml, type YamlEdit } from './source.ts'

const cannotEdit =
  'Atlas cannot edit the YAML file in place. Keep extensions as a block mapping with one entry per name, and rerun Atlas.'

let yamlModule: typeof Yaml | undefined

// Only Goose reads YAML, so other commands never load the package. The host
// readers are synchronous, which rules out a dynamic import. Bun bundles a
// literal require into the compiled binary.
function loadYaml(): typeof Yaml {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  yamlModule ??= require('yaml') as typeof Yaml

  return yamlModule
}

export type YamlConfig = {
  readonly parsed: ParsedYaml
  readonly data: unknown
}

// `invalid` reports text that is not one valid YAML document, including a
// repeated key. `unloadable` reports a document whose aliases cannot be
// resolved, or resolve to too many nodes.
export function parseYamlConfig(
  text: string,
  {
    invalid,
    unloadable,
  }: {
    readonly invalid: (cause: unknown) => Error
    readonly unloadable: (cause: unknown) => Error
  },
): YamlConfig {
  const yaml = loadYaml()
  const doc = yaml.parseDocument(text)
  const error = doc.errors[0]

  if (error !== undefined) throw invalid(error)

  let data: unknown

  try {
    data = doc.toJS()
  } catch (cause) {
    throw unloadable(cause)
  }

  return { parsed: { yaml, doc, text, ...sourceMarks(yaml, text) }, data }
}

// Writes one entry in a YAML mapping and leaves every other byte as it was.
// The write stops if the entry differs from what Atlas expects: absent for
// an add, or the installed value.
export function writeYamlEntry({
  root,
  user,
  file,
  change,
  installedSha256,
  signal,
}: {
  readonly root: string
  readonly user: boolean
  readonly file: string
  readonly change: YamlChange
  readonly installedSha256: string | undefined
  readonly signal: AbortSignal
}): void {
  signal.throwIfAborted()

  const { key, name, value } = change
  const path = writePath(root, file, user)
  const before = readStandaloneBytes(path, file)

  const text =
    before === undefined
      ? ''
      : decodeStateText(before, path, entryChangedDuringSync)

  const { parsed, data } = parseYamlConfig(text, {
    invalid: entryChangedDuringSync,
    unloadable: (cause) => new Error(cannotEdit, { cause }),
  })

  const config = data ?? {}

  if (!record(config)) throw entryChangedDuringSync()

  const entries = Object.hasOwn(config, key) ? (config[key] ?? {}) : {}

  if (!record(entries)) throw entryChangedDuringSync()

  const present = Object.hasOwn(entries, name)

  const expectedBefore =
    installedSha256 === undefined
      ? !present
      : present && entryHash(entries[name]) === installedSha256

  if (!expectedBefore) throw entryChangedDuringSync()

  const nextEntries = { ...entries }

  if (value === undefined) delete nextEntries[name]
  else nextEntries[name] = value

  const plan = planYamlEdits(parsed, change, entries[name])

  if (plan === undefined) throw new Error(cannotEdit)

  if (plan.kind === 'commented')
    throw new Error(
      `Member "${plan.field}" in entry "${name}" has a comment that this update would remove in ${portablePath(file)}. Remove the comment or the entry before rerunning Atlas.`,
    )

  const next = applyEdits(text, plan.edits)

  const expected: Record<string, unknown> = { ...config, [key]: nextEntries }

  if (plan.dropsKey === true) delete expected[key]

  verifyWritten(next, expected)

  if (before === undefined) {
    if (!createFile(path, next)) throw entryChangedDuringSync()

    return
  }

  publishOverSameBytes({ path, before, next, signal })
}

// The edited text must load to exactly the expected settings.
function verifyWritten(next: string, expected: HostEntries): void {
  const failed = (cause: unknown) => new Error(cannotEdit, { cause })

  const { data } = parseYamlConfig(next, {
    invalid: failed,
    unloadable: failed,
  })

  if (!isDeepStrictEqual(data, expected)) throw new Error(cannotEdit)
}

// Edits never overlap. An insertion sorts before a removal at the same
// offset, so it lands in front of the removed text.
function applyEdits(text: string, edits: readonly YamlEdit[]): string {
  const ordered = [...edits].sort((a, b) => a.start - b.start || a.end - b.end)
  let result = ''
  let cursor = 0

  for (const edit of ordered) {
    result += text.slice(cursor, edit.start) + edit.text
    cursor = edit.end
  }

  return result + text.slice(cursor)
}

// The offsets of every comment and of the first `...` marker, taken from
// the concrete syntax tree so a `#` inside a quoted string never counts.
function sourceMarks(
  yaml: typeof Yaml,
  text: string,
): Pick<ParsedYaml, 'comments' | 'docEnd'> {
  const comments: number[] = []
  let docEnd: number | undefined
  const pending: unknown[] = [...new yaml.Parser().parse(text)]

  while (pending.length > 0) {
    const token = pending.pop()

    if (Array.isArray(token)) pending.push(...(token as unknown[]))
    if (!record(token)) continue

    const { type, offset } = token

    if (typeof offset === 'number' && type === 'comment') comments.push(offset)
    if (typeof offset === 'number' && type === 'doc-end')
      docEnd = Math.min(docEnd ?? offset, offset)

    pending.push(...Object.values(token))
  }

  return { comments, docEnd }
}
