import { portablePath } from '../files/index.ts'
import { record } from '../json/index.ts'

export type Pack = {
  name: string
  version: string
  markdown: string
  description?: string
}

export type PackDescriptor = {
  schema: 1
  name: string
  version: string
  description?: string
  resources: readonly { kind: 'instructions' | 'skill'; path: string }[]
}

const identifier = /^[a-z][a-z0-9-]*$/
const exactVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const reservedSegment = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i

export function isResourcePath(path: string): boolean {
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
    throw new Error(
      `Invalid pack descriptor ${portablePath(label)}. Expected JSON.`,
    )
  }

  if (
    !record(value) ||
    value.schema !== 1 ||
    Object.keys(value).length !==
      (Object.hasOwn(value, 'description') ? 5 : 4) ||
    typeof value.name !== 'string' ||
    !identifier.test(value.name) ||
    typeof value.version !== 'string' ||
    !exactVersion.test(value.version) ||
    !Array.isArray(value.resources) ||
    value.resources.length === 0
  ) {
    throw new Error(
      `Invalid pack descriptor ${portablePath(label)}. Expected schema 1, a lowercase pack name, an exact stable version and at least one resource.`,
    )
  }

  const description = value.description

  if (
    description !== undefined &&
    (typeof description !== 'string' ||
      description.length === 0 ||
      description !== description.trim() ||
      [...description].length > 120 ||
      /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(
        description,
      ))
  ) {
    throw new Error(
      `Invalid description in pack descriptor ${portablePath(label)}. Use one plain line of 1 to 120 Unicode code points. Exclude leading and trailing whitespace, unpaired surrogates, and control and format characters.`,
    )
  }

  const resources: PackDescriptor['resources'][number][] = []
  const paths = new Set<string>()

  for (const resource of value.resources as unknown[]) {
    if (
      !record(resource) ||
      Object.keys(resource).length !== 2 ||
      (resource.kind !== 'instructions' && resource.kind !== 'skill') ||
      typeof resource.path !== 'string' ||
      !isResourcePath(resource.path) ||
      (resource.kind === 'instructions' && !resource.path.endsWith('.md'))
    ) {
      throw new Error(
        `Invalid resource in pack descriptor ${portablePath(label)}. Use a safe relative path to an instructions Markdown file (.md) or skill directory.`,
      )
    }

    const key = resource.path.toLowerCase()

    if (paths.has(key)) {
      throw new Error(
        `Duplicate resource path "${portablePath(resource.path)}" in pack descriptor ${portablePath(label)}.`,
      )
    }

    paths.add(key)
    resources.push({ kind: resource.kind, path: resource.path })
  }

  return {
    schema: 1,
    name: value.name,
    version: value.version,
    ...(description === undefined ? {} : { description }),
    resources,
  }
}

export function packDescriptor(
  raw: string,
  label: string,
  expectedName: string,
  expectedVersion: string,
) {
  const descriptor = parseDescriptor(raw, label)

  if (
    descriptor.name !== expectedName ||
    descriptor.version !== expectedVersion
  ) {
    throw new Error(
      `Descriptor ${label} does not identify ${expectedName}@${expectedVersion}.`,
    )
  }

  return descriptor
}

export function materializeDescriptor(
  descriptor: PackDescriptor,
  readText: (path: string) => string,
): Pack {
  const markdown = descriptor.resources
    .filter((resource) => resource.kind === 'instructions')
    .map((resource) => readText(resource.path))
    .join('\n\n')

  const { name, version, description } = descriptor

  return {
    name,
    version,
    markdown,
    ...(description === undefined ? {} : { description }),
  }
}
