import { join } from 'node:path'
import { mark } from '../output/index.ts'
import { allHosts } from '../hosts/index.ts'
import {
  type Manifest,
  type PackGroups,
  type Selection,
  parseManifest,
  invalidManifestJson,
  manifestSchema,
} from '../manifest/index.ts'
import {
  DestinationPlan,
  planStateIgnore,
  portablePath,
  readStateBytes,
  readStateText,
  stat,
} from '../files/index.ts'
import {
  type LockedPack,
  serializeLockfile,
  invalidLockJson,
  planCachedPackRemoval,
  readCachedPack,
  type Lockfile,
} from '../lock/index.ts'
import { renderGuidance } from '../guidance/index.ts'
import { type ProtectedSkillPaths } from '../skills/index.ts'
import { type FileResult } from './report.ts'
import {
  type ProjectContext,
  destination,
  label,
  scopeFlags,
} from './context.ts'
import { type ManifestLocation } from './manifest-file.ts'
import { validateState } from './write-lock.ts'
import { legacyGuidance } from './legacy-guidance.ts'
import { type Scaffold } from './init.ts'
import {
  targetHosts,
  unsupported,
  hostDestination,
  targets,
  planCodexConfig,
} from './host-targets.ts'
import {
  scopeTarget,
  planScopeRemoval,
  readScopeReceipts,
} from './scopes/index.ts'
import { planGuidanceWrites } from './plan-guidance-writes.ts'
import { hasAbsoluteSources } from './sources.ts'
import { publishWrites } from './publish/index.ts'
import {
  orderedDisabled,
  staleSections,
  toggleWarnings,
  toggleGroups,
} from './toggles/index.ts'

export type FileWrite = {
  boundary?: string
  path: string
  destination: string
  file: string
  current: Buffer | undefined
  value: string | Buffer | undefined
  folder?: string
  bridge?: boolean
  removeIdentity?: string
}

export function writePlan(
  context: ProjectContext,
  location: ManifestLocation,
  manifest: Manifest,
  resolved: PackGroups<Selection>,
  options: {
    writeManifest?: boolean
    dryRun?: boolean
    listFiles?: boolean
    scaffold?: Scaffold
    bridge?: Scaffold
    destinations?: DestinationPlan
    removeFolder?: string
    retiredPack?: LockedPack
    // The skill paths no planned file may reach. Read them under the skill
    // lock, or directly for a dry run.
    skillPaths: ProtectedSkillPaths
  },
) {
  const {
    writeManifest,
    dryRun,
    scaffold,
    bridge,
    removeFolder,
    destinations = new DestinationPlan(context.root),
  } = options

  validateState(context)
  const stateIgnore = planStateIgnore(context.root, context.scope === 'user')
  const legacy = legacyGuidance(context)
  const folders = Object.keys(resolved.scopes ?? {})

  const groups = toggleGroups(manifest, resolved)

  const section = renderGuidance(context.root, resolved.packs, context.scope, {
    scaffold,
    folders,
    toggles: groups.root.toggles,
  })

  const hosts = targetHosts(context, manifest)

  const messages = [
    ...unsupported(context, hosts),
    ...toggleWarnings(
      context,
      [groups.root, ...groups.scopes.values()],
      [groups.root, ...groups.scopes.values()].flatMap(staleSections),
    ),
  ]

  const writes: FileWrite[] = []
  const files: FileResult[] = []

  if (bridge)
    destinations.add(bridge.path, hostDestination(context, bridge.path))

  const knownScopes =
    removeFolder === undefined ? folders : [...folders, removeFolder]

  const receiptsPath = join(context.directory, 'scope-installs.json')

  const receipts = readScopeReceipts(
    knownScopes.length ? destination(context, receiptsPath) : undefined,
    label(context, receiptsPath),
  )

  const scopedTargets = folders.map((folder) =>
    scopeTarget(context, folder, groups.scopes.get(folder), knownScopes),
  )

  planGuidanceWrites(context, {
    guidance: [...targets(context, hosts, section), ...scopedTargets],
    folders,
    destinations,
    writes,
    messages,
    dryRun,
    legacy: legacy !== undefined,
    files: options.listFiles ? files : undefined,
  })

  if (removeFolder !== undefined)
    planScopeRemoval(
      context,
      removeFolder,
      knownScopes,
      receipts,
      destinations,
      writes,
      messages,
    )

  planCodexConfig(context, {
    hosts,
    destinations,
    writes,
    messages,
    dryRun,
    files: options.listFiles ? files : undefined,
  })

  destinations.refuse(options.skillPaths)

  const lockPath = destination(context, context.lockfile)
  const nextPins = lockSelections(resolved)
  const nextLock = serializeLockfile(nextPins)

  const packGroups = [
    nextPins.packs,
    ...Object.values(nextPins.scopes ?? {}).map(({ packs }) => packs),
  ]

  const retired = options.retiredPack

  const retireCache =
    retired &&
    retired.source !== 'atlas' &&
    !packGroups.some((packs) =>
      Object.values(packs).some(({ sha256 }) => sha256 === retired.sha256),
    )

  const removeCached = retireCache
    ? planCachedPackRemoval(context.cache, retired)
    : undefined

  const lockLabel = label(context, context.lockfile)

  const currentLock = readStateText(
    lockPath,
    (cause) => invalidLockJson(lockLabel, scopeFlags(context), cause),
    lockLabel,
  )

  const lockChanged = currentLock !== nextLock
  const manifestPath = destination(context, location.path)

  if (manifestPath === lockPath)
    throw new Error(
      `The manifest and guidance lock resolve to the same file at ${portablePath(manifestPath)}.`,
    )

  const serialized =
    JSON.stringify(orderedDisabled(manifest, groups), null, 2) + '\n'

  const currentManifest = readStateText(
    manifestPath,
    (cause) => invalidManifestJson(location.label, cause),
    location.label,
  )

  const onDisk =
    currentManifest === undefined
      ? undefined
      : parseManifest(currentManifest, location.label, context.scope)

  const legacyPersonalPaths =
    context.scope === 'user' &&
    onDisk !== undefined &&
    hasAbsoluteSources(onDisk)

  // An upgraded manifest is written with the lock, so both name the same routes.
  const upgraded = onDisk?.schema === 1 && manifest.schema === manifestSchema

  const manifestChanged =
    (writeManifest || legacyPersonalPaths || upgraded) &&
    currentManifest !== serialized

  if (options.listFiles) {
    files.push({ path: location.label, changed: manifestChanged === true })
    files.push({ path: lockLabel, changed: lockChanged })
  }

  if (legacy)
    messages.push([
      dryRun ? 'Would move guidance from ' : 'Guidance moved from ',
      mark('path', '.atlas/AGENTS.md'),
      ' into ',
      mark('path', 'AGENTS.md'),
      '.',
    ])

  const sourced = [
    resolved.packs,
    ...Object.values(resolved.scopes ?? {}).map(({ packs }) => packs),
  ]
    .flatMap((packs) => Object.values(packs))
    .filter((selection) => selection.lock.source !== 'atlas')

  if (sourced.length > 0) {
    destination(context, context.cache)
    const entry = stat(context.cache)

    if (entry && !entry.isDirectory())
      throw new Error('.atlas/cache must be a real directory.')

    readStateBytes(destination(context, join(context.cache, '.gitignore')))
    for (const selection of sourced)
      readCachedPack(context.cache, selection.lock)
  }

  return {
    counts: {
      packs: packGroups.reduce(
        (count, packs) => count + Object.keys(packs).length,
        0,
      ),
      hosts:
        context.scope === 'project'
          ? allHosts.length
          : hosts.filter(({ userInstruction }) => userInstruction).length,
    },
    files,
    changed:
      stateIgnore !== undefined ||
      writes.length > 0 ||
      lockChanged ||
      manifestChanged ||
      legacy !== undefined,
    messages,
    writes,
    apply: (beforeRename?: (path: string) => void) =>
      publishWrites(context, {
        location,
        stateIgnore,
        writes,
        receipts,
        receiptsPath,
        removeFolder,
        legacy,
        sourced,
        manifestPath,
        lockPath,
        removeCached,
        manifestChanged,
        serialized,
        lockChanged,
        nextLock,
        beforeRename,
      }),
  }
}

export function write(
  context: ProjectContext,
  location: ManifestLocation,
  manifest: Manifest,
  resolved: PackGroups<Selection>,
  options: { writeManifest: boolean; skillPaths: ProtectedSkillPaths },
) {
  const plan = writePlan(context, location, manifest, resolved, options)

  plan.apply(context.beforeGuidanceRename)

  return plan
}

export function lockSelections(resolved: PackGroups<Selection>): Lockfile {
  const lockPacks = (packs: Record<string, Selection>) =>
    Object.fromEntries(
      Object.entries(packs).map(([name, { lock }]) => [name, lock]),
    )

  const scopes = Object.fromEntries(
    Object.entries(resolved.scopes ?? {}).map(([folder, { packs }]) => [
      folder,
      { packs: lockPacks(packs) },
    ]),
  )

  return { schema: 1, packs: lockPacks(resolved.packs), scopes }
}
