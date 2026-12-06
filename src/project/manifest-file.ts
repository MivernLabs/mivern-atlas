import { join } from 'node:path'
import { AtlasError } from '../errors/index.ts'
import {
  stat,
  decodeStateText,
  readStateBytes,
  readStateText,
  pathValue,
} from '../files/index.ts'
import {
  parseManifest,
  invalidManifestJson,
  type Manifest,
  manifestRoutes,
  planUpgrade,
  manifestSchema,
  mcpManifestSchema,
} from '../manifest/index.ts'
import { skillSourceUses } from '../skills/index.ts'
import { type HostId } from '../hosts/index.ts'
import {
  type ProjectContext,
  label,
  initCommand,
  destination,
} from './context.ts'

export type ManifestLocation = { path: string; label: string }

export function manifestLocation(context: ProjectContext): ManifestLocation {
  const legacy = join(context.directory, 'atlas.json')

  if (context.scope === 'project' && stat(legacy)) {
    if (stat(context.manifest)) {
      throw new Error(
        'Both atlas.json and .atlas/atlas.json exist. Reconcile the files and keep the selection in root atlas.json.',
      )
    }

    return { path: legacy, label: label(context, legacy) }
  }

  return { path: context.manifest, label: label(context, context.manifest) }
}

export function rawManifest(
  context: ProjectContext,
  location: ManifestLocation,
): Manifest {
  const raw = readStateText(
    destination(context, location.path),
    (cause) => invalidManifestJson(location.label, cause),
    location.label,
  )

  if (raw === undefined)
    throw new Error(`Missing ${location.label}. Run ${initCommand(context)}.`)

  const manifest = parseManifest(raw, location.label, context.scope)

  if (
    manifest.mcp &&
    context.scope === 'project' &&
    location.path !== context.manifest
  )
    throw new Error(
      'Move .atlas/atlas.json to the project root to select MCP servers.',
    )

  return manifest
}

export function readManifest(
  context: ProjectContext,
  location: ManifestLocation,
): Manifest {
  return manifestRoutes(
    rawManifest(context, location),
    context.root,
    context.scope === 'user',
  )
}

// The hosts a personal profile pins, or undefined without a profile or a hosts array.
export function pinnedHosts(context: ProjectContext): HostId[] | undefined {
  if (context.scope !== 'user' || !stat(destination(context, context.manifest)))
    return undefined

  return readManifest(context, manifestLocation(context)).hosts
}

// A command that writes atlas.json upgrades legacy source routes in the same write.
export function manifestForWrite(
  context: ProjectContext,
  location: ManifestLocation,
  snapshot?: string,
): Manifest {
  const raw =
    snapshot === undefined
      ? rawManifest(context, location)
      : parseManifest(snapshot, location.label, context.scope)

  const routed = manifestRoutes(raw, context.root, context.scope === 'user')

  const { manifest } = planUpgrade(pathValue(context.root), raw, routed, () =>
    skillSourceUses(context.cwd, context.scope, context.homeOverride),
  )

  if (
    manifest.schema !== mcpManifestSchema ||
    Object.keys(manifest.mcp?.servers ?? {}).length > 0
  )
    return manifest

  const next: Manifest = { ...manifest, schema: manifestSchema }
  delete next.mcp

  return next
}

export function snapshotPickerManifest(
  context: ProjectContext,
  location: ManifestLocation,
  command: 'atlas update -i' | 'atlas rules -i',
): { snapshot: string | undefined; assertManifestUnchanged: () => void } {
  const path = destination(context, location.path)
  const initial = readStateBytes(path, location.label)

  const snapshot =
    initial === undefined
      ? undefined
      : decodeStateText(initial, path, (cause) =>
          invalidManifestJson(location.label, cause),
        )

  const alternate =
    context.scope === 'project'
      ? location.path === context.manifest
        ? join(context.directory, 'atlas.json')
        : context.manifest
      : undefined

  return {
    snapshot,
    assertManifestUnchanged() {
      const current = readStateBytes(
        destination(context, location.path),
        location.label,
      )

      if (
        current === undefined ||
        initial?.equals(current) !== true ||
        (alternate !== undefined && stat(alternate) !== undefined)
      ) {
        throw new AtlasError(
          'picker-manifest-changed',
          `${location.label} changed while the picker was open. Run ${command} again.`,
        )
      }
    },
  }
}

export function requirePackManifest(context: ProjectContext): void {
  rawManifest(context, manifestLocation(context))
}
