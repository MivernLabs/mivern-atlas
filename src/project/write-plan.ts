import { join } from 'node:path'
import {
  type Manifest,
  type PackGroups,
  type Selection,
  parseManifest,
  manifestSchema,
} from '../manifest/index.ts'
import {
  DestinationPlan,
  planStateIgnore,
  portablePath,
  readBytes,
  readOptional,
  stat,
} from '../files/index.ts'
import {
  type LockedPack,
  serializeLockfile,
  planCachedPackRemoval,
  readCachedPack,
  type Lockfile,
} from '../lock/index.ts'
import {
  renderGuidance,
  planGuidance,
  scopeClaudeBridge,
} from '../guidance/index.ts'
import { type ProjectContext, destination, label } from './context.ts'
import { type ManifestLocation } from './manifest-file.ts'
import { validateState } from './write-lock.ts'
import { legacyGuidance } from './legacy-guidance.ts'
import { type Scaffold } from './init.ts'
import {
  targetHosts,
  unsupported,
  hostDestination,
  targets,
  claudeFiles,
  planCodexConfig,
} from './host-targets.ts'
import { readScopeReceipts, scopeTarget, planScopeRemoval } from './scopes.ts'
import { hasAbsoluteSources } from './sources.ts'
import { publishWrites } from './publish.ts'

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
    scaffold?: Scaffold
    bridge?: Scaffold
    destinations?: DestinationPlan
    removeFolder?: string
    retiredPack?: LockedPack
  } = {},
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

  const section = renderGuidance(context.root, resolved.packs, context.scope, {
    scaffold,
    folders,
  })

  const hosts = targetHosts(context, manifest)
  const messages = unsupported(context, hosts)
  const writes: FileWrite[] = []

  if (bridge)
    destinations.add(bridge.path, hostDestination(context, bridge.path))

  const knownScopes =
    removeFolder === undefined ? folders : [...folders, removeFolder]

  const receiptsPath = knownScopes.length
    ? destination(context, join(context.directory, 'scope-installs.json'))
    : undefined

  const receipts = readScopeReceipts(receiptsPath)

  const scopedTargets = folders.map((folder) =>
    scopeTarget(context, folder, resolved.scopes![folder]!.packs, knownScopes),
  )

  for (const target of [
    ...targets(context, hosts, section),
    ...scopedTargets,
  ]) {
    const destination = hostDestination(context, target.path, target.boundary)
    destinations.add(target.path, destination)
    const current = readBytes(destination)

    const value = planGuidance(
      target,
      current,
      context.scope,
      target.folder === undefined && legacy !== undefined,
    )

    const route =
      destination === target.path
        ? target.file
        : portablePath(`${target.path} -> ${destination}`)

    if (value !== undefined) {
      writes.push({
        path: target.path,
        destination,
        file: target.file,
        current,
        value,
        folder: target.folder,
        boundary: target.boundary,
      })
    }

    if (
      context.scope === 'user' &&
      (value !== undefined || destination !== target.path)
    ) {
      messages.push(
        value === undefined
          ? `Current: ${route}`
          : `${dryRun ? 'Would write' : 'Wrote'} ${route}.`,
      )
    }
  }

  for (const folder of folders) {
    const directory = join(context.root, folder)

    if (claudeFiles(context, directory).length > 0) continue

    hostDestination(context, join(directory, '.claude', 'CLAUDE.md'))
    const path = join(directory, 'CLAUDE.md')
    const destination = hostDestination(context, path)
    const file = label(context, path)
    destinations.add(path, destination)

    writes.push({
      path,
      destination,
      file,
      folder,
      value: scopeClaudeBridge,
      current: undefined,
      bridge: true,
    })

    messages.push(`${dryRun ? 'Would create' : 'Created'} ${file}.`)
  }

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

  planCodexConfig(context, { hosts, destinations, writes, messages, dryRun })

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

  const lockChanged = readOptional(lockPath) !== nextLock
  const manifestPath = destination(context, location.path)

  if (manifestPath === lockPath)
    throw new Error(
      `The manifest and guidance lock resolve to the same file at ${portablePath(manifestPath)}.`,
    )

  const serialized = JSON.stringify(manifest, null, 2) + '\n'
  const currentManifest = readOptional(manifestPath)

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

  if (legacy)
    messages.push(
      dryRun
        ? 'Would move guidance from .atlas/AGENTS.md into AGENTS.md.'
        : 'Guidance moved from .atlas/AGENTS.md into AGENTS.md.',
    )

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

    readBytes(destination(context, join(context.cache, '.gitignore')))
    for (const selection of sourced)
      readCachedPack(context.cache, selection.lock)
  }

  return {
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
  writeManifest: boolean,
) {
  const plan = writePlan(context, location, manifest, resolved, {
    writeManifest,
  })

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
