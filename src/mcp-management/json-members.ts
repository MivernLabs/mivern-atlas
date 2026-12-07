import { lineEnding, portablePath } from '../files/index.ts'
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
import { copySplices } from './json-splice-verify.ts'

type ReplacePlan =
  | {
      readonly kind: 'ok'
      readonly bytes: Buffer
      readonly text: string
      readonly steps: readonly (readonly JsonSplice[])[]
    }
  | { readonly kind: 'refused'; readonly reason: string }
  | { readonly kind: 'invalid' }

type ReplaceOptions = {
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
}

export function memberCommentMessage(
  file: string,
  server: string,
  member: string,
): string {
  return `Member "${member}" in entry "${server}" has a comment that this update would remove in ${portablePath(file)}. Remove the comment or the entry before rerunning Atlas.`
}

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

  const closeIndent = lineIndent(text, entry.valueEnd - 1) ?? '    '

  const planned = planMemberReplace({
    bytes: Buffer.from(text, 'utf8'),
    text,
    objectStart: entry.valueStart,
    oldValue: oldEntry,
    newValue: newEntry,
    eol: lineEnding(text),
    fallbackIndent: closeIndent + '  ',
    fallbackCloseIndent: closeIndent,
    file,
    server: name,
  })

  if (planned.kind === 'refused') return planned.reason
}

export function replaceObjectMembers(options: ReplaceOptions):
  | {
      readonly bytes: Buffer
      readonly text: string
      readonly steps: readonly (readonly JsonSplice[])[]
    }
  | undefined {
  const planned = planMemberReplace(options)

  if (planned.kind === 'refused') throw new Error(planned.reason)
  if (planned.kind === 'invalid') return

  return { bytes: planned.bytes, text: planned.text, steps: planned.steps }
}

function planMemberReplace({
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
}: ReplaceOptions): ReplacePlan {
  const initial = jsonObjectProperties(text, objectStart)

  if (initial === undefined) return { kind: 'invalid' }

  const repeated = firstDuplicateKey(initial.properties)

  if (repeated !== undefined) {
    const path = prefix ? `${prefix}.${repeated}` : repeated

    return {
      kind: 'refused',
      reason: duplicateMemberMessage(file, server, path),
    }
  }

  let currentBytes = bytes
  let currentText = text
  const steps: (readonly JsonSplice[])[] = []

  const applyChecked = (
    splices: readonly JsonSplice[],
    memberPath: string,
  ): ReplacePlan | undefined => {
    for (const { start, end } of splices) {
      if (end > start && hasJsonComment(currentText.slice(start, end))) {
        return {
          kind: 'refused',
          reason: memberCommentMessage(file, server, memberPath),
        }
      }
    }

    const original = copySplices(splices)
    steps.push(original)

    currentBytes = applyByteSplices(
      currentBytes,
      currentText,
      copySplices(original),
    )

    currentText = currentBytes.toString('utf8')
  }

  for (const key of Object.keys(oldValue)) {
    if (Object.hasOwn(newValue, key)) continue

    const object = jsonObjectProperties(currentText, objectStart)

    const member =
      object === undefined ? undefined : lastProperty(object.properties, key)

    if (object === undefined || member === undefined) return { kind: 'invalid' }

    const path = prefix ? `${prefix}.${key}` : key

    const refused = applyChecked(
      removePropertySplices(currentText, objectStart, object.close, member),
      path,
    )

    if (refused !== undefined) return refused
  }

  for (const key of Object.keys(newValue)) {
    if (!Object.hasOwn(oldValue, key)) continue
    if (entryHash(oldValue[key]) === entryHash(newValue[key])) continue

    const object = jsonObjectProperties(currentText, objectStart)

    const member =
      object === undefined ? undefined : lastProperty(object.properties, key)

    if (member === undefined) return { kind: 'invalid' }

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
      const updated = planMemberReplace({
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

      if (updated.kind !== 'ok') return updated

      steps.push(...updated.steps)
      currentBytes = updated.bytes
      currentText = updated.text
      continue
    }

    const replacement = JSON.stringify(newMember, null, 2).replaceAll(
      '\n',
      eol + memberIndent,
    )

    const refused = applyChecked(
      [{ start: member.valueStart, end: member.valueEnd, replacement }],
      path,
    )

    if (refused !== undefined) return refused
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

    if (splices === undefined) return { kind: 'invalid' }

    const path = prefix ? `${prefix}.${key}` : key
    const refused = applyChecked(splices, path)

    if (refused !== undefined) return refused
  }

  return { kind: 'ok', bytes: currentBytes, text: currentText, steps }
}
