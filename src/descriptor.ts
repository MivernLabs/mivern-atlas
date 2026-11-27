export type Pack = { name: string; version: string; markdown: string }

export type PackDescriptor = {
  schema: 1
  name: string
  version: string
  resources: readonly { kind: 'instructions' | 'skill'; path: string }[]
}

const identifier = /^[a-z][a-z0-9-]*$/
const exactVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const reservedSegment = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function isResourcePath(path: string) {
  return path
    .split('/')
    .every(
      (segment) =>
        segment.length > 0 &&
        segment.trim() === segment &&
        !segment.endsWith('.') &&
        !/[\u0000-\u001f\u007f\\:*?"<>|%#]/.test(segment) &&
        !reservedSegment.test(segment),
    )
}

export function parseDescriptor(raw: string, label: string): PackDescriptor {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error(`Invalid pack descriptor ${label}. Expected JSON.`)
  }
  if (
    !isRecord(value) ||
    value.schema !== 1 ||
    Object.keys(value).length !== 4 ||
    typeof value.name !== 'string' ||
    !identifier.test(value.name) ||
    typeof value.version !== 'string' ||
    !exactVersion.test(value.version) ||
    !Array.isArray(value.resources) ||
    value.resources.length === 0
  ) {
    throw new Error(
      `Invalid pack descriptor ${label}. Expected schema 1, a lowercase pack name, an exact stable version and at least one resource.`,
    )
  }

  const resources: PackDescriptor['resources'][number][] = []
  const paths = new Set<string>()
  for (const resource of value.resources as unknown[]) {
    if (
      !isRecord(resource) ||
      Object.keys(resource).length !== 2 ||
      (resource.kind !== 'instructions' && resource.kind !== 'skill') ||
      typeof resource.path !== 'string' ||
      !isResourcePath(resource.path) ||
      (resource.kind === 'instructions' && !resource.path.endsWith('.md'))
    ) {
      throw new Error(
        `Invalid resource in pack descriptor ${label}. Use a safe relative path to an instructions Markdown file (.md) or skill directory.`,
      )
    }
    const key = resource.path.toLowerCase()
    if (paths.has(key)) {
      throw new Error(
        `Duplicate resource path "${resource.path}" in pack descriptor ${label}.`,
      )
    }
    paths.add(key)
    resources.push({ kind: resource.kind, path: resource.path })
  }
  return { schema: 1, name: value.name, version: value.version, resources }
}

export function materializeDescriptor(
  descriptor: PackDescriptor,
  readText: (path: string) => string,
): Pack {
  const markdown = descriptor.resources
    .filter((resource) => resource.kind === 'instructions')
    .map((resource) => readText(resource.path))
    .join('\n\n')
  return { name: descriptor.name, version: descriptor.version, markdown }
}
