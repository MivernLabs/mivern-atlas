import { isDeepStrictEqual } from 'node:util'
import {
  decodeStateText,
  lineEnding,
  readStateBytes,
  replaceFile,
  stat,
  writePath,
} from '../files/index.ts'
import { record } from '../json/index.ts'
import { entryChangedDuringSync, type HostEntries } from './driver.ts'
import { entryHash } from './installs.ts'
import { jsonPropertySpan } from './json-span.ts'

export function replaceClaudeProjectEntry({
  root,
  file,
  name,
  value,
  installedSha256,
  signal,
}: {
  readonly root: string
  readonly file: string
  readonly name: string
  readonly value: HostEntries
  readonly installedSha256: string
  readonly signal: AbortSignal
}): void {
  signal.throwIfAborted()

  const path = writePath(root, file, false)
  const before = configBytes(path)

  if (before === undefined) throw entryChangedDuringSync()

  const text = decodeStateText(before, path, entryChangedDuringSync)
  const doc = parseConfig(text)

  if (
    !record(doc) ||
    !record(doc.mcpServers) ||
    !Object.hasOwn(doc.mcpServers, name) ||
    entryHash(doc.mcpServers[name]) !== installedSha256
  )
    throw entryChangedDuringSync()

  const servers = jsonPropertySpan(text, text.indexOf('{'), 'mcpServers')
  const entry = servers && jsonPropertySpan(text, servers.start, name)

  if (entry === undefined || entry.end <= entry.start)
    throw entryChangedDuringSync()

  // Claude indents each level by two spaces. This value is two levels deep.
  const replacement = JSON.stringify(value, null, 2).replaceAll(
    '\n',
    `${lineEnding(text)}    `,
  )

  const start = Buffer.byteLength(text.slice(0, entry.start))
  const end = start + Buffer.byteLength(text.slice(entry.start, entry.end))

  const next = Buffer.concat([
    before.subarray(0, start),
    Buffer.from(replacement),
    before.subarray(end),
  ])

  const expected = { ...doc, mcpServers: { ...doc.mcpServers, [name]: value } }

  if (!isDeepStrictEqual(parseConfig(next.toString('utf8')), expected))
    throw entryChangedDuringSync()

  replaceFile(path, next, () => {
    signal.throwIfAborted()

    if (!configBytes(path)?.equals(before)) throw entryChangedDuringSync()
  })
}

function parseConfig(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch (cause) {
    if (cause instanceof SyntaxError) throw entryChangedDuringSync()

    throw cause
  }
}

function configBytes(path: string): Buffer | undefined {
  const entry = stat(path)

  if (entry?.isFile() && entry.nlink === 1) return readStateBytes(path)
}
