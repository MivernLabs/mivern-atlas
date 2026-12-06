import { isAbsolute } from 'node:path'
import { record } from '../json/index.ts'
import { type HostId, isHostId } from '../hosts/index.ts'
import { validateScopePath } from './scope-path.ts'
import {
  identifier,
  qualified,
  versionPattern,
  isSourceAlias,
} from './pack-name.ts'
import {
  type SourcePaths,
  type SourceSpec,
  isLocalSourcePath,
  isGithubSubdir,
} from './sources.ts'
import { mcpManifestSchema, parseMcp, type McpSelection } from './mcp.ts'
import { type DisabledSections, parseDisabled } from './disabled.ts'

export type Pin = string | { version: string; sha256: string }

export type PackGroup<T> = {
  packs: Record<string, T>
  disabled?: DisabledSections
}

export type PackGroups<T> = PackGroup<T> & {
  scopes?: Record<string, PackGroup<T>>
}

// Schema 1 reads a personal guidance source from the home as written and a skill's
// catalog from the home's resolved path, as earlier versions did. Schema 2 reads
// every route that leaves its anchor from the anchor's resolved path. Schema 3
// adds MCP selections and keeps the routes of schema 2.
export type Manifest = PackGroups<Pin> & {
  schema: 1 | 2 | typeof mcpManifestSchema
  sources?: SourcePaths
  hosts?: HostId[]
  mcp?: McpSelection
}

export const manifestSchema = 2

const commitPattern = /^[a-f0-9]{40}$/

const githubRepo =
  /^(?:https:\/\/github\.com\/)?[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/

export function invalidManifestJson(label: string, cause?: unknown): Error {
  return new Error(`${label} is not valid JSON.`, { cause })
}

export function parseManifest(
  raw: string,
  label: string,
  profile: 'project' | 'user' = 'project',
): Manifest {
  let value: unknown

  try {
    value = JSON.parse(raw)
  } catch (cause) {
    throw invalidManifestJson(label, cause)
  }

  if (
    !record(value) ||
    (value.schema !== 1 &&
      value.schema !== 2 &&
      value.schema !== mcpManifestSchema) ||
    !record(value.packs)
  ) {
    throw new Error(`${label} must have schema 1, 2 or 3 and a packs object.`)
  }

  const unsupported = Object.keys(value).find(
    (key) =>
      !['schema', 'packs', 'sources', 'hosts', 'disabled', 'scopes'].includes(
        key,
      ) && !(key === 'mcp' && value.schema === mcpManifestSchema),
  )

  if (unsupported !== undefined) {
    throw new Error(
      `Unsupported manifest field "${unsupported}". Check ${label} or use a compatible Atlas build.`,
    )
  }

  const hosts = value.hosts

  if (
    hosts !== undefined &&
    (!Array.isArray(hosts) || !hosts.every(isHostId))
  ) {
    throw new Error(
      `Expected hosts to be an array of Atlas host IDs in ${label}. Run atlas hosts for the supported IDs.`,
    )
  }

  let sources: SourcePaths | undefined

  if (Object.hasOwn(value, 'sources')) {
    if (!record(value.sources))
      throw new Error(`Expected a sources object in ${label}.`)

    sources = Object.fromEntries(
      Object.entries(value.sources).map(
        ([name, spec]): [string, SourceSpec] => {
          if (!isSourceAlias(name))
            throw new Error(`Invalid source alias "${name}" in ${label}.`)
          if (
            typeof spec === 'string' &&
            (isLocalSourcePath(spec) ||
              (profile === 'user' &&
                isAbsolute(spec) &&
                !/[\x00-\x1f]/.test(spec)))
          )
            return [name, spec]

          if (
            value.schema !== 1 &&
            record(spec) &&
            Object.keys(spec).length === 2 &&
            typeof spec.guidance === 'string' &&
            typeof spec.skills === 'string' &&
            isLocalSourcePath(spec.guidance) &&
            isLocalSourcePath(spec.skills)
          ) {
            return [name, { guidance: spec.guidance, skills: spec.skills }]
          }

          if (
            record(spec) &&
            Object.keys(spec).every((key) =>
              ['repo', 'ref', 'path'].includes(key),
            ) &&
            typeof spec.repo === 'string' &&
            githubRepo.test(spec.repo) &&
            typeof spec.ref === 'string' &&
            commitPattern.test(spec.ref) &&
            (spec.path === undefined ||
              (typeof spec.path === 'string' && isGithubSubdir(spec.path)))
          ) {
            return [
              name,
              {
                repo: spec.repo,
                ref: spec.ref,
                ...(spec.path === undefined ? {} : { path: spec.path }),
              },
            ]
          }

          throw new Error(
            `Invalid source "${name}" in ${label}. Use a relative directory or a GitHub repository with an exact commit SHA.`,
          )
        },
      ),
    )
  }

  const packs = parsePins(value.packs, label)

  const disabled = Object.hasOwn(value, 'disabled')
    ? parseDisabled(value.disabled, packs, label)
    : undefined

  let scopes: Manifest['scopes']

  if (Object.hasOwn(value, 'scopes')) {
    if (profile === 'user')
      throw new Error(
        `Per-path scopes are only supported in project manifests. Remove scopes from ${label}.`,
      )
    if (!record(value.scopes))
      throw new Error(`Expected a scopes object in ${label}.`)

    const canonical = new Map<string, string>()

    scopes = Object.fromEntries(
      Object.entries(value.scopes).map(([path, scope]) => {
        validateScopePath(path, label)
        const key = path.toLowerCase()
        const previous = canonical.get(key)

        if (previous !== undefined)
          throw new Error(
            `Scope "${path}" differs only in case from "${previous}" in ${label}. Use one spelling.`,
          )

        canonical.set(key, path)
        const where = `${label} scopes[${JSON.stringify(path)}]`

        if (
          !record(scope) ||
          !record(scope.packs) ||
          !Object.keys(scope).every((key) =>
            ['packs', 'disabled'].includes(key),
          )
        ) {
          throw new Error(
            `Expected ${where} to contain only a packs object and an optional disabled object.`,
          )
        }

        const scopePacks = parsePins(scope.packs, where)

        const scopeDisabled = Object.hasOwn(scope, 'disabled')
          ? parseDisabled(scope.disabled, scopePacks, where)
          : undefined

        return [
          path,
          {
            packs: scopePacks,
            ...(scopeDisabled === undefined ? {} : { disabled: scopeDisabled }),
          },
        ]
      }),
    )
  }

  const mcp = Object.hasOwn(value, 'mcp')
    ? parseMcp(value.mcp, label)
    : undefined

  return {
    schema: value.schema,
    ...(mcp === undefined ? {} : { mcp }),
    ...(sources === undefined ? {} : { sources }),
    ...(hosts === undefined ? {} : { hosts }),
    packs,
    ...(disabled === undefined ? {} : { disabled }),
    ...(scopes === undefined ? {} : { scopes }),
  }
}

function parsePins(value: Record<string, unknown>, label: string) {
  const pins: [string, Pin][] = []

  for (const [name, pin] of Object.entries(value)) {
    if (
      identifier.test(name) &&
      typeof pin === 'string' &&
      versionPattern.test(pin)
    ) {
      pins.push([name, pin])
    } else if (
      qualified.test(name) &&
      record(pin) &&
      Object.keys(pin).length === 2 &&
      typeof pin.version === 'string' &&
      versionPattern.test(pin.version) &&
      typeof pin.sha256 === 'string' &&
      /^[a-f0-9]{64}$/.test(pin.sha256)
    ) {
      pins.push([name, { version: pin.version, sha256: pin.sha256 }])
    } else {
      throw new Error(`Invalid pack pin in ${label}: ${name}.`)
    }
  }

  return Object.fromEntries(pins)
}
