import { isDeepStrictEqual } from 'node:util'
import {
  decodeStateText,
  lineEnding,
  portablePath,
  readStateBytes,
  replaceFile,
  stat,
  writePath,
} from '../files/index.ts'
import { record, stripJsonComments } from '../json/index.ts'
import { entryChangedDuringSync, type HostEntries } from './driver.ts'
import { entryHash } from './installs.ts'
import {
  applyByteSplices,
  insertPropertySplices,
  lastProperty,
  lineIndent,
  removePropertySplices,
} from './json-edit.ts'
import { jsonObjectProperties, jsonRootObjectStart } from './json-span.ts'

type Location = {
  readonly base: string
  readonly user: boolean
  readonly file: string
  readonly signal: AbortSignal
}

export function addJsonMcpEntry({
  base,
  user,
  file,
  name,
  value,
  signal,
}: Location & {
  readonly name: string
  readonly value: HostEntries
}): void {
  signal.throwIfAborted()

  const path = writePath(base, file, user)
  const before = standaloneBytes(path, file)

  if (before === undefined) {
    const next = Buffer.from(
      JSON.stringify({ mcpServers: { [name]: value } }, null, 2) + '\n',
      'utf8',
    )

    replaceFile(path, next, () => {
      signal.throwIfAborted()

      if (stat(path) !== undefined) throw entryChangedDuringSync()
    })

    return
  }

  const text = decodeStateText(before, path, entryChangedDuringSync)
  const doc = parseConfig(text)

  if (!record(doc)) throw entryChangedDuringSync()

  const existingServers = Object.hasOwn(doc, 'mcpServers')
    ? doc.mcpServers
    : undefined

  if (existingServers !== undefined && !record(existingServers))
    throw entryChangedDuringSync()

  if (existingServers !== undefined && Object.hasOwn(existingServers, name))
    throw new Error(
      'An entry appeared before Atlas could add it. Rerun Atlas to inspect it.',
    )

  const rootStart = jsonRootObjectStart(text)

  const rootObj =
    rootStart === undefined ? undefined : jsonObjectProperties(text, rootStart)

  if (rootStart === undefined || rootObj === undefined)
    throw entryChangedDuringSync()

  const eol = lineEnding(text)
  const serversProp = lastProperty(rootObj.properties, 'mcpServers')

  const splices =
    serversProp === undefined
      ? insertPropertySplices(
          text,
          rootStart,
          'mcpServers',
          { [name]: value },
          eol,
          '  ',
          '',
        )
      : insertPropertySplices(
          text,
          serversProp.valueStart,
          name,
          value,
          eol,
          '    ',
          '  ',
        )

  if (splices === undefined) throw entryChangedDuringSync()

  const next = applyByteSplices(before, text, splices)

  const expected = {
    ...doc,
    mcpServers: { ...(existingServers ?? {}), [name]: value },
  }

  verifyAndPublish({ path, before, next, expected, signal })
}

export function replaceJsonMcpEntry({
  base,
  user,
  file,
  name,
  value,
  installedSha256,
  signal,
}: Location & {
  readonly name: string
  readonly value: HostEntries
  readonly installedSha256: string
}): void {
  signal.throwIfAborted()

  const path = writePath(base, file, user)
  const before = standaloneBytes(path, file)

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

  const rootStart = jsonRootObjectStart(text)

  const rootObj =
    rootStart === undefined ? undefined : jsonObjectProperties(text, rootStart)

  const serversProp =
    rootObj === undefined
      ? undefined
      : lastProperty(rootObj.properties, 'mcpServers')

  const serversObj =
    serversProp === undefined
      ? undefined
      : jsonObjectProperties(text, serversProp.valueStart)

  const entryProp =
    serversObj === undefined
      ? undefined
      : lastProperty(serversObj.properties, name)

  if (entryProp === undefined || entryProp.valueEnd <= entryProp.valueStart)
    throw entryChangedDuringSync()

  const eol = lineEnding(text)
  const indent = lineIndent(text, entryProp.keyStart) ?? '    '

  const replacement = JSON.stringify(value, null, 2).replaceAll(
    '\n',
    eol + indent,
  )

  const next = applyByteSplices(before, text, [
    { start: entryProp.valueStart, end: entryProp.valueEnd, replacement },
  ])

  const expected = { ...doc, mcpServers: { ...doc.mcpServers, [name]: value } }
  verifyAndPublish({ path, before, next, expected, signal })
}

export function removeJsonMcpEntry({
  base,
  user,
  file,
  name,
  signal,
}: Location & { readonly name: string }): void {
  signal.throwIfAborted()

  const path = writePath(base, file, user)
  const before = standaloneBytes(path, file)

  if (before === undefined) throw entryChangedDuringSync()

  let currentBytes = before
  let currentText = decodeStateText(currentBytes, path, entryChangedDuringSync)
  const doc = parseConfig(currentText)

  if (
    !record(doc) ||
    !record(doc.mcpServers) ||
    !Object.hasOwn(doc.mcpServers, name)
  )
    throw entryChangedDuringSync()

  const nextServers = { ...doc.mcpServers }
  delete nextServers[name]
  const expected = { ...doc, mcpServers: nextServers }

  for (;;) {
    const rootStart = jsonRootObjectStart(currentText)

    const rootObj =
      rootStart === undefined
        ? undefined
        : jsonObjectProperties(currentText, rootStart)

    const serversProp =
      rootObj === undefined
        ? undefined
        : lastProperty(rootObj.properties, 'mcpServers')

    const serversObj =
      serversProp === undefined
        ? undefined
        : jsonObjectProperties(currentText, serversProp.valueStart)

    if (serversProp === undefined || serversObj === undefined)
      throw entryChangedDuringSync()

    const target = lastProperty(serversObj.properties, name)

    if (target === undefined) break

    const splices = removePropertySplices(
      currentText,
      serversProp.valueStart,
      serversObj.close,
      target,
    )

    currentBytes = applyByteSplices(currentBytes, currentText, splices)
    currentText = currentBytes.toString('utf8')
  }

  verifyAndPublish({ path, before, next: currentBytes, expected, signal })
}

function verifyAndPublish({
  path,
  before,
  next,
  expected,
  signal,
}: {
  readonly path: string
  readonly before: Buffer
  readonly next: Buffer
  readonly expected: Record<string, unknown>
  readonly signal: AbortSignal
}): void {
  if (!isDeepStrictEqual(parseConfig(next.toString('utf8')), expected))
    throw entryChangedDuringSync()

  replaceFile(path, next, () => {
    signal.throwIfAborted()

    if (!configBytes(path)?.equals(before)) throw entryChangedDuringSync()
  })
}

function parseConfig(text: string): unknown {
  try {
    return JSON.parse(stripJsonComments(text))
  } catch (cause) {
    if (cause instanceof SyntaxError) throw entryChangedDuringSync()

    throw cause
  }
}

function standaloneBytes(path: string, file: string): Buffer | undefined {
  const entry = stat(path)

  if (entry === undefined) return undefined

  if (!entry.isFile() || entry.nlink > 1)
    throw new Error(
      `Expected a standalone config file at ${portablePath(file)}.`,
    )

  return readStateBytes(path)
}

function configBytes(path: string): Buffer | undefined {
  const entry = stat(path)

  if (entry?.isFile() && entry.nlink === 1) return readStateBytes(path)
}
