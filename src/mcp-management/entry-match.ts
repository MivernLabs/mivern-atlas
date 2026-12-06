import { record } from '../json/index.ts'
import { type McpServerSelection } from '../manifest/index.ts'
import { type DriverTarget } from './driver.ts'
import { entryHash } from './installs.ts'

export function differingField(
  target: DriverTarget,
  selection: McpServerSelection,
  value: unknown,
): string | undefined {
  if (!record(value)) return '(entire entry)'

  const expected = target.expectedEntry(selection)
  const actual = target.normalizeEntry?.(value) ?? value

  for (const field of new Set([
    ...Object.keys(expected),
    ...Object.keys(actual),
  ])) {
    if (
      !Object.hasOwn(expected, field) ||
      !Object.hasOwn(actual, field) ||
      entryHash(actual[field]) !== entryHash(expected[field])
    )
      return field
  }
}
