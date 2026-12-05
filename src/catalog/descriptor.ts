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

type PackIdentity = Pick<PackDescriptor, 'name' | 'version'>

type DescriptorInspection = {
  identity: PackIdentity | undefined
  resources: PackDescriptor['resources']
} & (
  | { descriptor: PackDescriptor; problems: readonly [] }
  | { descriptor: undefined; problems: readonly [string, ...string[]] }
)

export function inspectDescriptor(
  raw: string,
  label: string,
): DescriptorInspection {
  const resources: PackDescriptor['resources'][number][] = []
  let value: unknown

  try {
    value = JSON.parse(raw)
  } catch {
    return {
      identity: undefined,
      descriptor: undefined,
      resources,
      problems: [
        `Invalid pack descriptor ${portablePath(label)}. Expected JSON.`,
      ],
    }
  }

  const invalidHeader = `Invalid pack descriptor ${portablePath(label)}. Expected schema 1, a lowercase pack name, an exact stable version and at least one resource. Keep only the supported fields.`

  if (!record(value)) {
    return {
      identity: undefined,
      descriptor: undefined,
      resources,
      problems: [invalidHeader],
    }
  }

  const { name, version } = value

  const identity =
    typeof name === 'string' && typeof version === 'string'
      ? { name, version }
      : undefined

  const entries: unknown[] = Array.isArray(value.resources)
    ? value.resources
    : []

  const validHeader =
    value.schema === 1 &&
    Object.keys(value).length ===
      (Object.hasOwn(value, 'description') ? 5 : 4) &&
    identity !== undefined &&
    identifier.test(identity.name) &&
    exactVersion.test(identity.version) &&
    entries.length > 0

  const description = value.description

  const validDescription =
    description === undefined ||
    (typeof description === 'string' &&
      description.length > 0 &&
      description === description.trim() &&
      [...description].length <= 120 &&
      !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(
        description,
      ))

  const invalidDescription = `Invalid description in pack descriptor ${portablePath(label)}. Use one plain line of 1 to 120 Unicode code points. Exclude leading and trailing whitespace, unpaired surrogates, and control and format characters.`
  const resourceProblems: string[] = []
  const paths = new Set<string>()

  for (const [index, resource] of entries.entries()) {
    if (!isPackResource(resource)) {
      resourceProblems.push(
        `Invalid resource in pack descriptor ${portablePath(label)}. Entry ${index + 1} needs a safe relative path to an instructions Markdown file (.md) or skill directory.`,
      )

      continue
    }

    const key = resource.path.toLowerCase()

    if (paths.has(key)) {
      resourceProblems.push(
        `Duplicate resource path "${portablePath(resource.path)}" in pack descriptor ${portablePath(label)}. Give each resource a distinct path.`,
      )

      continue
    }

    paths.add(key)
    resources.push({ kind: resource.kind, path: resource.path })
  }

  const inspected = { identity, resources }

  if (!validHeader) {
    return {
      ...inspected,
      descriptor: undefined,
      problems: [
        invalidHeader,
        ...(validDescription ? [] : [invalidDescription]),
        ...resourceProblems,
      ],
    }
  }

  if (!validDescription) {
    return {
      ...inspected,
      descriptor: undefined,
      problems: [invalidDescription, ...resourceProblems],
    }
  }

  const [first, ...remaining] = resourceProblems

  if (first !== undefined) {
    return {
      ...inspected,
      descriptor: undefined,
      problems: [first, ...remaining],
    }
  }

  return {
    ...inspected,
    descriptor: {
      schema: 1,
      ...identity,
      ...(description !== undefined ? { description } : {}),
      resources,
    },
    problems: [],
  }
}

function isPackResource(
  resource: unknown,
): resource is PackDescriptor['resources'][number] {
  return (
    record(resource) &&
    Object.keys(resource).length === 2 &&
    (resource.kind === 'instructions' || resource.kind === 'skill') &&
    typeof resource.path === 'string' &&
    isResourcePath(resource.path) &&
    (resource.kind !== 'instructions' || resource.path.endsWith('.md'))
  )
}

export function parseDescriptor(raw: string, label: string): PackDescriptor {
  const { descriptor, problems } = inspectDescriptor(raw, label)

  if (descriptor === undefined) {
    throw new Error(problems[0])
  }

  return descriptor
}

export function checkPackIdentity(
  identity: PackIdentity,
  label: string,
  expected: PackIdentity,
): void {
  const mismatch =
    identity.name !== expected.name || identity.version !== expected.version

  if (mismatch) {
    throw new Error(
      `Descriptor ${label} does not identify ${expected.name}@${expected.version}.`,
    )
  }
}

export function packDescriptor(
  raw: string,
  label: string,
  expectedName: string,
  expectedVersion: string,
) {
  const descriptor = parseDescriptor(raw, label)

  checkPackIdentity(descriptor, label, {
    name: expectedName,
    version: expectedVersion,
  })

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
