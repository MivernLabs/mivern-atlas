import { join } from 'node:path'
import { mark } from '../output/index.ts'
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
  fileChange,
  type FileChange,
  planStateIgnore,
  readStateBytes,
  readStateText,
  stat,
  serializedText,
} from '../files/index.ts'
import {
  type LockedPack,
  serializeLockfile,
  invalidLockJson,
  cachedPackChange,
  cacheIgnoreChange,
  type Lockfile,
} from '../lock/index.ts'
import { renderGuidance } from '../guidance/index.ts'
import { type ProtectedSkillPaths } from '../skills/index.ts'
import { projectCounts, type FileResult } from './report.ts'
import {
  type ProjectContext,
  destination,
  label,
  scopeFlags,
} from './context.ts'
import { type ManifestLocation } from './manifest-file.ts'
import { guidanceStatePaths, retirePackCache } from './lockfile.ts'
import { validateState } from './write-lock.ts'
import { legacyGuidance } from './legacy-guidance.ts'
import { type InitAttributes } from './init-attributes.ts'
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
import {
  measureHostBudgets,
  type CodexBudgetSettings,
  type HostBudget,
} from './budgets/index.ts'
import { hasAbsoluteSources } from './sources.ts'
import { publishWrites } from './publish/index.ts'
import { previewGuidanceWrites, stateIgnoreChange } from './preview-writes.ts'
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
  owned?: FileChange['content']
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
    attributes?: InitAttributes | undefined
    destinations?: DestinationPlan
    removeFolder?: string
    retiredPack?: LockedPack
    skillLock?: { path: string; text: string }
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
    attributes,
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

  const hosts = context.scope === 'user' ? targetHosts(context, manifest) : []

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

  const measured = planGuidanceWrites(context, {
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

  if (attributes && context.scope === 'project')
    destinations.add(attributes.path, attributes.destination)

  destinations.refuse(options.skillPaths)

  const { lockPath, manifestPath } = guidanceStatePaths(context, location)
  const nextPins = lockSelections(resolved)

  const removeCached = retirePackCache(context, options.retiredPack, nextPins)

  const lockLabel = label(context, context.lockfile)

  const currentLock = readStateText(
    lockPath,
    (cause) => invalidLockJson(lockLabel, scopeFlags(context), cause),
    lockLabel,
  )

  const nextLock = serializedText(serializeLockfile(nextPins), currentLock)
  const lockChanged = currentLock !== nextLock

  const currentManifest = readStateText(
    manifestPath,
    (cause) => invalidManifestJson(location.label, cause),
    location.label,
  )

  const serialized = serializedText(
    JSON.stringify(orderedDisabled(manifest, groups), null, 2) + '\n',
    currentManifest,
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

  const cacheChanges: FileChange[] = []

  if (sourced.length > 0) {
    destination(context, context.cache)
    const entry = stat(context.cache)

    if (entry && !entry.isDirectory())
      throw new Error('.atlas/cache must be a real directory.')

    const ignorePath = join(context.cache, '.gitignore')
    destination(context, ignorePath)
    readStateBytes(ignorePath)
    const ignore = cacheIgnoreChange(context.cache)

    if (ignore) cacheChanges.push(ignore)

    for (const { lock, pack } of sourced) {
      const change = cachedPackChange(context.cache, lock, pack.markdown)

      if (change) cacheChanges.push(change)
    }
  }

  return {
    counts: projectCounts(context.scope, nextPins, hosts),
    files,
    changed:
      stateIgnore !== undefined ||
      attributes !== undefined ||
      writes.length > 0 ||
      lockChanged ||
      manifestChanged ||
      options.skillLock !== undefined ||
      legacy !== undefined ||
      cacheChanges.length > 0,
    messages,
    writes,
    budgets(
      mode: 'current' | 'projected',
      codexSettings?: () => CodexBudgetSettings,
    ): HostBudget[] {
      return measureHostBudgets(context, manifest, {
        measured,
        groups,
        mode,
        personalHosts: hosts,
        codexSettings,
      })
    },
    preview(): FileChange[] {
      const changes = previewGuidanceWrites(writes, receipts, receiptsPath)

      if (legacy)
        changes.push(fileChange(legacy.path, legacy.current, undefined))
      if (manifestChanged)
        changes.push({
          path: manifestPath,
          action: currentManifest === undefined ? 'create' : 'change',
        })
      if (lockChanged) changes.push(fileChange(lockPath, currentLock, nextLock))

      if (options.skillLock) {
        const { path, text } = options.skillLock
        changes.push(fileChange(path, readStateBytes(path), text))
      }

      if (attributes)
        changes.push(
          fileChange(attributes.path, attributes.current, attributes.value),
        )

      if (stateIgnore) changes.push(stateIgnoreChange(stateIgnore))

      return [...changes, ...cacheChanges]
    },
    apply: (beforeRename?: (path: string) => void) =>
      publishWrites(context, {
        location,
        stateIgnore,
        attributes,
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
        skillLock: options.skillLock,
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
