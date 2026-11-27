import { resolve, join, relative, isAbsolute, sep } from 'node:path'
import { mkdirSync, rmdirSync } from 'node:fs'
import { type Scope, userHome } from '../hosts/index.ts'
import {
  stat,
  atlasDirectory,
  readOptional,
  pathValue,
  shellWord,
  validateAtlasState,
  fileIdentity,
  readBytes,
  writePath,
} from '../files/index.ts'
import {
  parseManifest,
  type Manifest,
  manifestRoutes,
  planUpgrade,
} from '../manifest/index.ts'
import { skillSourceUses, withSkillWriteLock } from '../skills/index.ts'
import { type Lockfile, parseLockfile } from '../lock/index.ts'
import { assertLegacyGuidance } from '../guidance/index.ts'

export type ManifestLocation = { path: string; label: string }

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export type ProjectContext = {
  readonly cwd: string
  readonly root: string
  readonly directory: string
  readonly manifest: string
  readonly lockfile: string
  readonly cache: string
  readonly scope: Scope
  readonly homeOverride: string | undefined
  readonly beforeGuidanceRename: ((path: string) => void) | undefined
}

export function createProject(
  root: string,
  scope: Scope = 'project',
  home?: string,
  beforeGuidanceRename?: (path: string) => void,
): ProjectContext {
  const cwd = resolve(root)
  const projectRoot = scope === 'user' ? userHome(home) : cwd
  const directory = join(projectRoot, '.atlas')
  const config = scope === 'user' ? directory : projectRoot
  return {
    cwd,
    root: projectRoot,
    directory,
    manifest: join(config, 'atlas.json'),
    lockfile: join(config, 'atlas.lock.json'),
    cache: join(directory, 'cache'),
    scope,
    homeOverride: home,
    beforeGuidanceRename,
  }
}

export function label(context: ProjectContext, path: string): string {
  const label = relative(context.root, path)
  if (context.scope === 'project') return label
  return isAbsolute(label) || label === '..' || label.startsWith(`..${sep}`)
    ? path
    : `~/${label.split(sep).join('/')}`
}

export function initCommand(context: ProjectContext): string {
  return context.scope === 'user'
    ? 'atlas init --scope user'
    : 'atlas init in the project root'
}

export function lockMessage(context: ProjectContext): string {
  return `Atlas has a write lock. Wait for the active command to finish. If it was interrupted, confirm no Atlas process is writing, remove ${label(context, join(context.directory, '.write-lock'))}, then rerun your command.`
}

export function hasDirectory(context: ProjectContext): boolean {
  return stat(atlasDirectory(context.root)) !== undefined
}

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

export function scopeFlags(context: ProjectContext): string {
  return context.scope === 'user'
    ? ` --scope user${context.homeOverride === undefined ? '' : ` --home ${shellWord(context.homeOverride)}`}`
    : ''
}

// A command that writes atlas.json upgrades it to schema 2 in the same write.
export function manifestForWrite(
  context: ProjectContext,
  location: ManifestLocation,
): Manifest {
  return upgradePlan(context, location).manifest
}

// Any write that may upgrade atlas.json takes the manifest lock and then the
// skill lock, the order skill add uses, so a skill cannot start using a source
// between the upgrade's check and its write.
export function withUpgradeLock<T>(
  context: ProjectContext,
  action: () => Promise<T>,
): Promise<T> {
  return withWriteLock(context, () => {
    const location = manifestLocation(context)
    const upgrades =
      stat(location.path) !== undefined &&
      rawManifest(context, location).schema === 1
    return upgrades
      ? withSkillWriteLock(
          context.cwd,
          context.scope,
          context.homeOverride,
          action,
        )
      : action()
  })
}

export function readLock(context: ProjectContext): Lockfile | undefined {
  const raw = readOptional(destination(context, context.lockfile))
  return raw === undefined ? undefined : parseLockfile(raw)
}

export function validateState(context: ProjectContext): void {
  validateAtlasState(context.root, context.scope === 'user')
}

export async function withWriteLock<T>(
  context: ProjectContext,
  action: () => Promise<T>,
): Promise<T> {
  validateState(context)
  if (!hasDirectory(context)) {
    throw new Error(`Missing .atlas directory. Run ${initCommand(context)}.`)
  }
  const lock = join(destination(context, context.directory), '.write-lock')
  try {
    mkdirSync(lock)
  } catch (error) {
    if (stat(lock)) throw new Error(lockMessage(context))
    throw error
  }
  const identity = fileIdentity(lock)
  try {
    return await action()
  } finally {
    if (
      stat(context.directory)?.isDirectory() &&
      fileIdentity(lock) === identity
    )
      rmdirSync(lock)
  }
}

export function legacyGuidance(context: ProjectContext) {
  if (context.scope === 'user') return undefined
  const path = join(context.directory, 'AGENTS.md')
  const current = readBytes(path)
  if (current === undefined) return undefined
  assertLegacyGuidance(current.toString('utf8'))
  return { path, current }
}

export function destination(context: ProjectContext, path: string): string {
  return writePath(context.root, path, context.scope === 'user')
}
