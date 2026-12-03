import { type PackGroups, validateScopePath } from '../manifest/index.ts'
import { scopedCommand } from '../output/index.ts'
import { record } from '../json/index.ts'

export type LockedPack = {
  version: string
  sha256: string
  source: string
  commit?: string
}

export type Lockfile = PackGroups<LockedPack> & { schema: 1 }

const defaultLabel = 'atlas.lock.json'

const segment = '[a-z][a-z0-9-]*'

const packName = new RegExp(`^${segment}(?:/${segment})?$`)

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

export const digestPattern = /^[a-f0-9]{64}$/

const commitPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/

const maxSourceLength = 2048

/** JSON.parse silently keeps the last duplicate key, which would lose data. Scan syntactically valid JSON for repeats. */
function findDuplicateKey(raw: string): string | undefined {
  const frames: ({ keys: Set<string>; expectKey: boolean } | null)[] = []

  for (let index = 0; index < raw.length; index++) {
    const char = raw[index]!

    if (char === '{') frames.push({ keys: new Set(), expectKey: true })
    else if (char === '[') frames.push(null)
    else if (char === '}' || char === ']') frames.pop()
    else if (char === ',') {
      const top = frames[frames.length - 1]

      if (top) top.expectKey = true
    } else if (char === '"') {
      let end = index + 1
      while (raw[end] !== '"') end += raw[end] === '\\' ? 2 : 1
      const top = frames[frames.length - 1]

      if (top?.expectKey) {
        const key = JSON.parse(raw.slice(index, end + 1)) as string

        if (top.keys.has(key)) return key

        top.keys.add(key)
        top.expectKey = false
      }

      index = end
    }
  }

  return undefined
}

function validatePin(label: string, where: string, value: unknown): LockedPack {
  if (!record(value))
    throw new Error(
      `Invalid ${label}: ${where} must be an object with version, sha256 and source.`,
    )

  const unsupported = Object.keys(value).find(
    (key) => !['version', 'sha256', 'source', 'commit'].includes(key),
  )

  if (unsupported !== undefined) {
    throw new Error(
      `Invalid ${label}: unsupported field "${unsupported}" in ${where}. Check the file or use a compatible Atlas build.`,
    )
  }

  const { version, sha256, source, commit } = value

  if (typeof version !== 'string' || !versionPattern.test(version)) {
    throw new Error(
      `Invalid ${label}: ${where}.version must be an exact version such as 1.0.0.`,
    )
  }

  if (typeof sha256 !== 'string' || !digestPattern.test(sha256)) {
    throw new Error(
      `Invalid ${label}: ${where}.sha256 must be 64 lowercase hexadecimal characters.`,
    )
  }

  if (
    typeof source !== 'string' ||
    source.trim() === '' ||
    source !== source.trim() ||
    source.length > maxSourceLength ||
    /[\x00-\x1f\x7f]/.test(source)
  ) {
    throw new Error(
      `Invalid ${label}: ${where}.source must be a nonempty single-line string without surrounding whitespace, up to ${maxSourceLength} characters.`,
    )
  }

  if (
    commit !== undefined &&
    (typeof commit !== 'string' || !commitPattern.test(commit))
  ) {
    throw new Error(
      `Invalid ${label}: ${where}.commit must be a full lowercase Git commit SHA (40 or 64 hexadecimal characters).`,
    )
  }

  return {
    version,
    sha256,
    source,
    ...(commit === undefined ? {} : { commit }),
  }
}

function validateLock(value: unknown, label: string): Lockfile {
  if (!record(value))
    throw new Error(
      `Invalid ${label}: expected a JSON object with schema and packs.`,
    )

  if (value.schema !== 1) {
    throw new Error(
      `Invalid ${label}: unsupported schema ${JSON.stringify(value.schema) ?? '(missing)'}. This Atlas build reads schema 1.`,
    )
  }

  const unsupported = Object.keys(value).find(
    (key) => key !== 'schema' && key !== 'packs' && key !== 'scopes',
  )

  if (unsupported !== undefined) {
    throw new Error(
      `Invalid ${label}: unsupported field "${unsupported}". Check the file or use a compatible Atlas build.`,
    )
  }

  const packs = validatePacks(label, value.packs, 'packs')
  let scopes: Lockfile['scopes']

  if (Object.hasOwn(value, 'scopes')) {
    if (!record(value.scopes))
      throw new Error(`Invalid ${label}: scopes must be an object.`)

    scopes = Object.fromEntries(
      Object.entries(value.scopes).map(([path, scope]) => {
        validateScopePath(path, label)
        const where = `scopes[${JSON.stringify(path)}]`

        if (
          !record(scope) ||
          Object.keys(scope).length !== 1 ||
          !Object.hasOwn(scope, 'packs')
        ) {
          throw new Error(
            `Invalid ${label}: ${where} must contain only a packs object.`,
          )
        }

        return [
          path,
          { packs: validatePacks(label, scope.packs, `${where}.packs`) },
        ]
      }),
    )
  }

  return { schema: 1, packs, ...(scopes === undefined ? {} : { scopes }) }
}

function validatePacks(label: string, value: unknown, where: string) {
  if (!record(value))
    throw new Error(`Invalid ${label}: ${where} must be an object.`)

  return Object.fromEntries(
    Object.entries(value).map(([name, pin]) => {
      if (!packName.test(name)) {
        throw new Error(
          `Invalid ${label}: pack name "${name}" is not allowed in ${where}. Use name or source/name with lowercase letters, digits and hyphens.`,
        )
      }

      return [name, validatePin(label, `${where}.${name}`, pin)]
    }),
  )
}

export function invalidLockJson(
  label: string,
  flags: string | undefined,
  cause?: unknown,
): Error {
  return new Error(
    `${label} is not valid JSON. Restore it from version control or remove it and run ${scopedCommand('atlas sync', flags)} to resolve the pins again.`,
    { cause },
  )
}

export function parseLockfile(
  raw: string,
  options: { label: string; flags: string | undefined },
): Lockfile {
  const { label } = options
  let value: unknown

  try {
    value = JSON.parse(raw)
  } catch (cause) {
    throw invalidLockJson(label, options.flags, cause)
  }

  const duplicate = findDuplicateKey(raw)

  if (duplicate !== undefined) {
    throw new Error(
      `Invalid ${label}: duplicate key "${duplicate}". Resolve the conflict, keeping one entry.`,
    )
  }

  return validateLock(value, label)
}

/** Canonical form: validated, packs sorted by code point, fixed field order, two-space indent, trailing newline. */
export function serializeLockfile(lock: Lockfile): string {
  const valid = validateLock(lock, defaultLabel)

  const sortedPacks = (packs: Lockfile['packs']) =>
    Object.fromEntries(
      Object.keys(packs)
        .sort()
        .map((name) => [name, packs[name]!]),
    )

  const paths = Object.keys(valid.scopes ?? {}).sort()

  const scopes = Object.fromEntries(
    paths.map((path) => [
      path,
      { packs: sortedPacks(valid.scopes![path]!.packs) },
    ]),
  )

  return (
    JSON.stringify(
      {
        schema: 1,
        packs: sortedPacks(valid.packs),
        ...(paths.length ? { scopes } : {}),
      },
      null,
      2,
    ) + '\n'
  )
}
