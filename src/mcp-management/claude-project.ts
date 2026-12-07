import {
  decodeStateText,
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
  let doc: unknown

  try {
    doc = JSON.parse(text)
  } catch (cause) {
    if (cause instanceof SyntaxError) throw entryChangedDuringSync()

    throw cause
  }

  if (
    !record(doc) ||
    !record(doc.mcpServers) ||
    !Object.hasOwn(doc.mcpServers, name) ||
    entryHash(doc.mcpServers[name]) !== installedSha256
  )
    throw entryChangedDuringSync()

  const servers = jsonPropertySpan(text, text.indexOf('{'), 'mcpServers')
  const entry = servers && jsonPropertySpan(text, servers.start, name)

  if (entry === undefined) throw entryChangedDuringSync()

  // Claude indents each level by two spaces. This value is two levels deep.
  const replacement = JSON.stringify(value, null, 2).replaceAll('\n', '\n    ')
  const start = Buffer.byteLength(text.slice(0, entry.start))
  const end = start + Buffer.byteLength(text.slice(entry.start, entry.end))

  const next = Buffer.concat([
    before.subarray(0, start),
    Buffer.from(replacement),
    before.subarray(end),
  ])

  replaceFile(path, next, () => {
    signal.throwIfAborted()

    if (!configBytes(path)?.equals(before)) throw entryChangedDuringSync()
  })
}

function configBytes(path: string): Buffer | undefined {
  const entry = stat(path)

  if (entry?.isFile() && entry.nlink === 1) return readStateBytes(path)
}
