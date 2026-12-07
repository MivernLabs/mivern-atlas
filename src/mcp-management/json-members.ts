import { portablePath } from '../files/index.ts'
import { record } from '../json/index.ts'
import { type HostEntries } from './driver.ts'
import { entryHash } from './installs.ts'
import { duplicateMemberMessage, firstDuplicateKey } from './json-duplicates.ts'
import {
  applyByteSplices,
  insertPropertySplices,
  type JsonSplice,
  lineIndent,
  removePropertySplices,
} from './json-edit.ts'
import {
  hasJsonComment,
  jsonObjectProperties,
  jsonRootObjectStart,
  lastProperty,
} from './json-scan.ts'

export function commentedReplaceMemberRefusal(
  text: string | undefined,
  file: string,
  name: string,
  oldEntry: unknown,
  newEntry: HostEntries,
): string | undefined {
  if (text === undefined || !record(oldEntry)) return

  const rootStart = jsonRootObjectStart(text)

  const root =
    rootStart === undefined ? undefined : jsonObjectProperties(text, rootStart)

  const servers = root && lastProperty(root.properties, 'mcpServers')

  const serversObj =
    servers === undefined
      ? undefined
      : jsonObjectProperties(text, servers.valueStart)

  const entry = serversObj && lastProperty(serversObj.properties, name)

  if (entry === undefined || text[entry.valueStart] !== '{') return

  const member = findChangedCommentedMember({
    text,
    objectStart: entry.valueStart,
    oldValue: oldEntry,
    newValue: newEntry,
  })

  if (member !== undefined) return memberCommentMessage(file, name, member)
}

export function memberCommentMessage(
  file: string,
  server: string,
  member: string,
): string {
  return `Member "${member}" in entry "${server}" contains a comment in ${portablePath(file)}. Remove the comment or the entry before rerunning Atlas.`
}

export function findChangedCommentedMember({
  text,
  objectStart,
  oldValue,
  newValue,
  prefix = '',
}: {
  readonly text: string
  readonly objectStart: number
  readonly oldValue: Readonly<Record<string, unknown>>
  readonly newValue: Readonly<Record<string, unknown>>
  readonly prefix?: string
}): string | undefined {
  const object = jsonObjectProperties(text, objectStart)

  if (object === undefined) return

  for (const key of Object.keys(oldValue)) {
    if (Object.hasOwn(newValue, key)) continue

    const member = lastProperty(object.properties, key)

    if (
      member !== undefined &&
      hasJsonComment(text.slice(member.valueStart, member.valueEnd))
    )
      return prefix ? `${prefix}.${key}` : key
  }

  for (const key of Object.keys(newValue)) {
    if (!Object.hasOwn(oldValue, key)) continue
    if (entryHash(oldValue[key]) === entryHash(newValue[key])) continue

    const member = lastProperty(object.properties, key)

    if (member === undefined) continue

    const oldMember = oldValue[key]
    const newMember = newValue[key]
    const path = prefix ? `${prefix}.${key}` : key

    if (
      record(oldMember) &&
      record(newMember) &&
      text[member.valueStart] === '{'
    ) {
      const nested = findChangedCommentedMember({
        text,
        objectStart: member.valueStart,
        oldValue: oldMember,
        newValue: newMember,
        prefix: path,
      })

      if (nested !== undefined) return nested

      continue
    }

    if (hasJsonComment(text.slice(member.valueStart, member.valueEnd)))
      return path
  }
}

export function replaceObjectMembers({
  bytes,
  text,
  objectStart,
  oldValue,
  newValue,
  eol,
  fallbackIndent,
  fallbackCloseIndent,
  file,
  server,
  prefix = '',
}: {
  readonly bytes: Buffer
  readonly text: string
  readonly objectStart: number
  readonly oldValue: Readonly<Record<string, unknown>>
  readonly newValue: Readonly<Record<string, unknown>>
  readonly eol: string
  readonly fallbackIndent: string
  readonly fallbackCloseIndent: string
  readonly file: string
  readonly server: string
  readonly prefix?: string
}): { readonly bytes: Buffer; readonly text: string } | undefined {
  const initial = jsonObjectProperties(text, objectStart)

  if (initial === undefined) return

  const repeated = firstDuplicateKey(initial.properties)

  if (repeated !== undefined) {
    const path = prefix ? `${prefix}.${repeated}` : repeated
    throw new Error(duplicateMemberMessage(file, server, path))
  }

  let currentBytes = bytes
  let currentText = text

  const apply = (splices: readonly JsonSplice[]) => {
    currentBytes = applyByteSplices(currentBytes, currentText, splices)
    currentText = currentBytes.toString('utf8')
  }

  for (const key of Object.keys(oldValue)) {
    if (Object.hasOwn(newValue, key)) continue

    const object = jsonObjectProperties(currentText, objectStart)

    const member =
      object === undefined ? undefined : lastProperty(object.properties, key)

    if (object === undefined || member === undefined) return

    if (hasJsonComment(currentText.slice(member.valueStart, member.valueEnd))) {
      const path = prefix ? `${prefix}.${key}` : key
      throw new Error(memberCommentMessage(file, server, path))
    }

    apply(removePropertySplices(currentText, objectStart, object.close, member))
  }

  for (const key of Object.keys(newValue)) {
    if (!Object.hasOwn(oldValue, key)) continue
    if (entryHash(oldValue[key]) === entryHash(newValue[key])) continue

    const object = jsonObjectProperties(currentText, objectStart)

    const member =
      object === undefined ? undefined : lastProperty(object.properties, key)

    if (member === undefined) return

    const oldMember = oldValue[key]
    const newMember = newValue[key]
    const path = prefix ? `${prefix}.${key}` : key

    const memberIndent =
      lineIndent(currentText, member.keyStart) ?? fallbackIndent

    if (
      record(oldMember) &&
      record(newMember) &&
      currentText[member.valueStart] === '{'
    ) {
      const updated = replaceObjectMembers({
        bytes: currentBytes,
        text: currentText,
        objectStart: member.valueStart,
        oldValue: oldMember,
        newValue: newMember,
        eol,
        fallbackIndent: memberIndent + '  ',
        fallbackCloseIndent: memberIndent,
        file,
        server,
        prefix: path,
      })

      if (updated === undefined) return

      currentBytes = updated.bytes
      currentText = updated.text
      continue
    }

    if (hasJsonComment(currentText.slice(member.valueStart, member.valueEnd)))
      throw new Error(memberCommentMessage(file, server, path))

    const replacement = JSON.stringify(newMember, null, 2).replaceAll(
      '\n',
      eol + memberIndent,
    )

    apply([{ start: member.valueStart, end: member.valueEnd, replacement }])
  }

  for (const key of Object.keys(newValue)) {
    if (Object.hasOwn(oldValue, key)) continue

    const splices = insertPropertySplices(
      currentText,
      objectStart,
      key,
      newValue[key],
      eol,
      fallbackIndent,
      fallbackCloseIndent,
    )

    if (splices === undefined) return

    apply(splices)
  }

  return { bytes: currentBytes, text: currentText }
}
