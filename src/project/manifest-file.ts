import { join } from 'node:path'
import { stat, readOptional, pathValue } from '../files/index.ts'
import {
  parseManifest,
  type Manifest,
  manifestRoutes,
  planUpgrade,
} from '../manifest/index.ts'
import { skillSourceUses } from '../skills/index.ts'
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

    return { path: legacy, label: '.atlas/atlas.json' }
  }

  return { path: context.manifest, label: label(context, context.manifest) }
}

export function rawManifest(
  context: ProjectContext,
  location: ManifestLocation,
): Manifest {
  const raw = readOptional(destination(context, location.path))

  if (raw === undefined)
    throw new Error(`Missing ${location.label}. Run ${initCommand(context)}.`)

  return parseManifest(raw, location.label, context.scope)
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

// See planUpgrade in upgrade.ts.
function upgradePlan(context: ProjectContext, location: ManifestLocation) {
  return planUpgrade(
    pathValue(context.root),
    rawManifest(context, location),
    readManifest(context, location),
    () => skillSourceUses(context.cwd, context.scope, context.homeOverride),
  )
}

// A command that writes atlas.json upgrades it to schema 2 in the same write.
export function manifestForWrite(
  context: ProjectContext,
  location: ManifestLocation,
): Manifest {
  return upgradePlan(context, location).manifest
}
