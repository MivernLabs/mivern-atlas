import {
  NotRegularFile,
  isAccessDenied,
  readStateText,
} from '../../files/index.ts'
import { record } from '../../json/index.ts'

const skillName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

// A skill state file that sync cannot read. file is the label doctor shows.
export class SkillStateError extends Error {
  constructor(
    readonly file: string,
    message: string,
    cause?: unknown,
  ) {
    super(message, cause === undefined ? undefined : { cause })
  }
}

export function invalidSkillStateJson(label: string, cause?: unknown): Error {
  return new SkillStateError(label, `${label} is not valid JSON.`, cause)
}

export function readMap<T>(
  path: string,
  { label, key }: { label: string; key: string },
  validate: (value: unknown) => value is T,
): Record<string, T> {
  let text: string | undefined

  try {
    text = readStateText(path, (cause) => invalidSkillStateJson(label, cause))
  } catch (error) {
    if (error instanceof NotRegularFile)
      throw new SkillStateError(label, `${label} must be a regular file.`)

    if (error instanceof Error && isAccessDenied(error.cause))
      throw new SkillStateError(label, error.message, error.cause)

    throw error
  }

  if (text === undefined) return {}

  let data: unknown

  try {
    data = JSON.parse(text)
  } catch (cause) {
    throw invalidSkillStateJson(label, cause)
  }

  if (
    !record(data) ||
    data.schema !== 1 ||
    Object.keys(data).length !== 2 ||
    !record(data[key])
  ) {
    throw new SkillStateError(
      label,
      `${label} must contain schema 1 and a ${key} object.`,
    )
  }

  const pairs: [string, T][] = []

  for (const [name, item] of Object.entries(data[key])) {
    if (!skillName.test(name) || name.length > 64 || !validate(item))
      throw new SkillStateError(
        label,
        `Invalid skill entry "${name}" in ${label}.`,
      )

    pairs.push([name, item])
  }

  return Object.fromEntries(pairs)
}
