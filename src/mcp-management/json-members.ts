import { record } from '../json/index.ts'
import { entryHash } from './installs.ts'
import {
  applyByteSplices,
  insertPropertySplices,
  type JsonSplice,
  lastProperty,
  lineIndent,
  removePropertySplices,
} from './json-edit.ts'
import { jsonObjectProperties, type JsonProperty } from './json-scan.ts'

export function replaceObjectMembers({
  bytes,
  text,
  objectStart,
  oldValue,
  newValue,
  eol,
  fallbackIndent,
  fallbackCloseIndent,
}: {
  readonly bytes: Buffer
  readonly text: string
  readonly objectStart: number
  readonly oldValue: Readonly<Record<string, unknown>>
  readonly newValue: Readonly<Record<string, unknown>>
  readonly eol: string
  readonly fallbackIndent: string
  readonly fallbackCloseIndent: string
}): { readonly bytes: Buffer; readonly text: string } | undefined {
  const initial = jsonObjectProperties(text, objectStart)

  if (initial === undefined) return

  if (hasDuplicateKeys(initial.properties)) {
    const replacement = JSON.stringify(newValue, null, 2).replaceAll(
      '\n',
      eol + fallbackCloseIndent,
    )

    const next = applyByteSplices(bytes, text, [
      { start: objectStart, end: initial.close + 1, replacement },
    ])

    return { bytes: next, text: next.toString('utf8') }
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
      })

      if (updated === undefined) return

      currentBytes = updated.bytes
      currentText = updated.text
      continue
    }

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

function hasDuplicateKeys(properties: readonly JsonProperty[]): boolean {
  const seen = new Set<string>()

  for (const { name } of properties) {
    if (seen.has(name)) return true

    seen.add(name)
  }

  return false
}
