import {
  decodeStateText,
  lineEnding,
  replaceFile,
  stat,
  writePath,
} from '../files/index.ts'
import { record } from '../json/index.ts'
import { entryChangedDuringSync, type HostEntries } from './driver.ts'
import {
  entryAmbiguityMessage,
  inspectJsonAmbiguity,
} from './json-duplicates.ts'
import {
  applyByteSplices,
  insertPropertySplices,
  lineIndent,
  removePropertySplices,
} from './json-edit.ts'
import { readStandaloneBytes } from './json-file.ts'
import { replaceObjectMembers } from './json-members.ts'
import {
  type JsonLocation,
  parseJsonConfig,
  readOwnedJsonConfig,
  verifyAndPublishJson,
} from './json-publish.ts'
import {
  jsonObjectProperties,
  jsonRootObjectStart,
  lastProperty,
} from './json-scan.ts'
import { jsonPropertySpan } from './json-span.ts'

export function addJsonMcpEntry({
  base,
  user,
  file,
  name,
  value,
  signal,
  format = 'JSON with comments',
}: JsonLocation & {
  readonly name: string
  readonly value: HostEntries
}): void {
  signal.throwIfAborted()

  const path = writePath(base, file, user)
  const before = readStandaloneBytes(path, file)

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
  const doc = parseJsonConfig(text, format)

  if (!record(doc)) throw entryChangedDuringSync()

  const ambiguity = entryAmbiguityMessage(
    inspectJsonAmbiguity(text),
    file,
    name,
  )

  if (ambiguity !== undefined) throw new Error(ambiguity)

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

  verifyAndPublishJson({ path, before, next, expected, format, signal })
}

export function replaceJsonMcpEntry({
  base,
  user,
  file,
  name,
  value,
  installedSha256,
  signal,
  format = 'JSON with comments',
  preserveMembers = true,
  rejectDuplicates = true,
}: JsonLocation & {
  readonly name: string
  readonly value: HostEntries
  readonly installedSha256: string
  readonly preserveMembers?: boolean
  readonly rejectDuplicates?: boolean
}): void {
  const { path, before, text, doc, servers } = readOwnedJsonConfig({
    base,
    user,
    file,
    name,
    installedSha256,
    signal,
    format,
    rejectDuplicates,
  })

  const rootStart = jsonRootObjectStart(text)

  const serversSpan =
    rootStart === undefined
      ? undefined
      : jsonPropertySpan(text, rootStart, 'mcpServers')

  const entry = serversSpan && jsonPropertySpan(text, serversSpan.start, name)

  if (entry === undefined || entry.end <= entry.start)
    throw entryChangedDuringSync()

  const eol = lineEnding(text)
  const oldEntry = servers[name]
  let next: Buffer

  if (preserveMembers && record(oldEntry) && text[entry.start] === '{') {
    const closeIndent = lineIndent(text, entry.end - 1) ?? '    '

    const updated = replaceObjectMembers({
      bytes: before,
      text,
      objectStart: entry.start,
      oldValue: oldEntry,
      newValue: value,
      eol,
      fallbackIndent: closeIndent + '  ',
      fallbackCloseIndent: closeIndent,
      file,
      server: name,
    })

    if (updated === undefined) throw entryChangedDuringSync()

    next = updated.bytes
  } else {
    // Claude indents each level by two spaces. This value is two levels deep.
    const replacement = JSON.stringify(value, null, 2).replaceAll(
      '\n',
      `${eol}    `,
    )

    next = applyByteSplices(before, text, [
      { start: entry.start, end: entry.end, replacement },
    ])
  }

  const expected = { ...doc, mcpServers: { ...servers, [name]: value } }
  verifyAndPublishJson({ path, before, next, expected, format, signal })
}

export function removeJsonMcpEntry({
  base,
  user,
  file,
  name,
  installedSha256,
  signal,
  format = 'JSON with comments',
}: JsonLocation & {
  readonly name: string
  readonly installedSha256: string
}): void {
  const { path, before, text, doc, servers } = readOwnedJsonConfig({
    base,
    user,
    file,
    name,
    installedSha256,
    signal,
    format,
    rejectDuplicates: true,
  })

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

  const target =
    serversObj === undefined
      ? undefined
      : lastProperty(serversObj.properties, name)

  if (
    serversProp === undefined ||
    serversObj === undefined ||
    target === undefined
  )
    throw entryChangedDuringSync()

  const splices = removePropertySplices(
    text,
    serversProp.valueStart,
    serversObj.close,
    target,
  )

  const next = applyByteSplices(before, text, splices)
  const nextServers = { ...servers }
  delete nextServers[name]
  const expected = { ...doc, mcpServers: nextServers }

  verifyAndPublishJson({ path, before, next, expected, format, signal })
}
