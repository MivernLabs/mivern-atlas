const segment = '[a-z][a-z0-9-]*'

export const identifier = new RegExp(`^${segment}$`)

export const qualified = new RegExp(`^(${segment})/(${segment})$`)

export const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

export function isSourceAlias(name: string): boolean {
  return identifier.test(name)
}

export function packRequest(request: string): {
  name: string
  version: string | undefined
} {
  const at = request.lastIndexOf('@')
  const name = at < 0 ? request : request.slice(0, at)
  const version = at < 0 ? undefined : request.slice(at + 1)

  if (
    (!identifier.test(name) && !qualified.test(name)) ||
    (version !== undefined && !versionPattern.test(version))
  ) {
    throw new Error(
      `Invalid pack request "${request}". Use name, source/name, or append @MAJOR.MINOR.PATCH.`,
    )
  }

  return { name, version }
}
