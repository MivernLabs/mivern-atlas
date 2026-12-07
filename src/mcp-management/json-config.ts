import {
  createFile,
  decodeStateText,
  lineEnding,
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
  type JsonSplice,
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
import { copySplices } from './json-splice-verify.ts'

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

    signal.throwIfAborted()

    if (!createFile(path, next)) throw entryChangedDuringSync()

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

  const serversObj =
    serversProp && jsonObjectProperties(text, serversProp.valueStart)

  if (serversProp !== undefined && serversObj === undefined)
    throw entryChangedDuringSync()

  const containerStart = serversProp ? serversProp.valueStart : rootStart
  const containerClose = serversObj ? serversObj.close : rootObj.close
  const key = serversProp ? name : 'mcpServers'
  const insertedValue = serversProp ? value : { [name]: value }

  const splices = insertPropertySplices(
    text,
    containerStart,
    key,
    insertedValue,
    eol,
    serversProp ? '    ' : '  ',
    serversProp ? '  ' : '',
  )

  if (splices === undefined) throw entryChangedDuringSync()

  const next = applyByteSplices(before, text, copySplices(splices))

  verifyAndPublishJson({
    path,
    before,
    text,
    next,
    edited: {
      kind: 'add',
      creatingMcpServers: serversProp === undefined,
      containerStart,
      containerClose,
      splices,
      key,
      insertedValue,
    },
    doc,
    servers: existingServers ?? {},
    name,
    expectedEntry: value,
    format,
    signal,
  })
}

export function replaceJsonMcpEntry(
  options: JsonLocation & {
    readonly name: string
    readonly value: HostEntries
    readonly installedSha256: string
    readonly preserveMembers?: boolean
    readonly rejectDuplicates?: boolean
  },
): void {
  const {
    file,
    name,
    value,
    signal,
    format = 'JSON with comments',
    preserveMembers = true,
    rejectDuplicates = true,
  } = options

  const { path, before, text, doc, servers } = readOwnedJsonConfig({
    ...options,
    format,
    rejectDuplicates,
  })

  const rootStart = jsonRootObjectStart(text)

  const serversSpan =
    rootStart !== undefined
      ? jsonPropertySpan(text, rootStart, 'mcpServers')
      : undefined

  const entry = serversSpan && jsonPropertySpan(text, serversSpan.start, name)

  if (!entry || entry.end <= entry.start) throw entryChangedDuringSync()

  const eol = lineEnding(text)
  const oldEntry = servers[name]
  let next: Buffer
  let steps: readonly (readonly JsonSplice[])[]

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
    steps = updated.steps
  } else {
    // Claude indents each level by two spaces. This value is two levels deep.
    const replacement = JSON.stringify(value, null, 2).replaceAll(
      '\n',
      `${eol}    `,
    )

    const splices: readonly JsonSplice[] = [
      { start: entry.start, end: entry.end, replacement },
    ]

    next = applyByteSplices(before, text, copySplices(splices))
    steps = [splices]
  }

  verifyAndPublishJson({
    path,
    before,
    text,
    next,
    edited: { kind: 'replace', start: entry.start, end: entry.end, steps },
    doc,
    servers,
    name,
    expectedEntry: value,
    format,
    rejectDuplicates,
    signal,
  })
}

export function removeJsonMcpEntry(
  options: JsonLocation & {
    readonly name: string
    readonly installedSha256: string
  },
): void {
  const { name, signal, format = 'JSON with comments' } = options

  const { path, before, text, doc, servers } = readOwnedJsonConfig({
    ...options,
    format,
    rejectDuplicates: true,
  })

  const rootStart = jsonRootObjectStart(text)

  const rootObj =
    rootStart !== undefined ? jsonObjectProperties(text, rootStart) : undefined

  const serversProp = rootObj && lastProperty(rootObj.properties, 'mcpServers')

  const serversObj =
    serversProp && jsonObjectProperties(text, serversProp.valueStart)

  const target = serversObj && lastProperty(serversObj.properties, name)

  if (!serversProp || !serversObj || !target) throw entryChangedDuringSync()

  const splices = removePropertySplices(
    text,
    serversProp.valueStart,
    serversObj.close,
    target,
  )

  const next = applyByteSplices(before, text, copySplices(splices))

  verifyAndPublishJson({
    path,
    before,
    text,
    next,
    edited: {
      kind: 'remove',
      containerStart: serversProp.valueStart,
      containerClose: serversObj.close,
      soleProperty: serversObj.properties.length === 1,
      target,
      splices,
    },
    doc,
    servers,
    name,
    expectedEntry: undefined,
    format,
    signal,
  })
}
