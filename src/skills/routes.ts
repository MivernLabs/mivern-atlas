import { join, dirname, basename } from 'node:path'
import { readFileSync, realpathSync } from 'node:fs'
import {
  portablePath,
  type PathValue,
  writePath,
  stat,
  anchorPath,
  anchorBase,
  anchorRoute,
  UnsafeDestination,
  atlasDirectory,
  hostWritePath,
} from '../files/index.ts'
import { hosts, skillDirs, userHome } from '../hosts/index.ts'
import { errorMessage } from '../errors/index.ts'
import {
  type SkillHost,
  type SkillScope,
  type Skill,
  personalSkillSource,
  type SkillSelection,
  statePath,
  type InstallPath,
} from './state/index.ts'
import { type InstallItem } from './install-plan.ts'
import {
  marker,
  digest,
  collectLocal,
  UnsupportedSkillResource,
  HardLinkedResource,
} from './resources.ts'
import { isLocalRequest } from './sources.ts'

export function hostUsesRoute(
  root: PathValue,
  route: SkillRoute,
  ids: SkillHost[],
): boolean {
  return hosts.some(
    (host) =>
      ids.includes(host.id) &&
      skillDirs(host, 'user').some(
        (dir) => join(root.written, dir) === dirname(route.requested),
      ),
  )
}

function destinationBase(
  scope: PathValue,
  scopeType: SkillScope,
  base: string,
) {
  const destination = writePath(scope, base, scopeType === 'user')
  const entry = stat(destination)

  if (entry && !entry.isDirectory())
    throw new Error(
      `Skill destination "${portablePath(base)}" must be a real directory.`,
    )

  return destination
}

export function planTarget(options: {
  target: string
  skill: Skill
  sha256: string
  home?: PathValue
  restored?: string
  legacySource?: string
  catalogRoot?: string
}): InstallItem['action'] {
  const { target, skill, sha256, home, restored, legacySource, catalogRoot } =
    options

  const user = home !== undefined
  const existing = restored ?? target
  const entry = stat(existing)

  if (!entry) return 'install'

  const ownership = entry.isDirectory()
    ? stat(join(existing, marker))
    : undefined

  if (!ownership?.isFile()) {
    if (entry.isDirectory() && !ownership) {
      try {
        if (digest(collectLocal(existing, 'adopt', user)) === sha256)
          return 'adopt'
      } catch (error) {
        if (!(error instanceof UnsupportedSkillResource)) {
          throw new Error(
            `Cannot check unmanaged skill "${portablePath(target)}": ${errorMessage(error)}`,
            { cause: error },
          )
        }

        if (user && error instanceof HardLinkedResource) throw error
      }
    }

    throw new Error(
      `An unmanaged skill exists at "${portablePath(target)}". Move it aside before installing with Atlas.`,
    )
  }

  if (user && ownership.nlink > 1)
    throw new Error(
      `Skill ownership file at "${portablePath(target)}" has multiple hard links. Replace it with a standalone file.`,
    )

  const installed = JSON.parse(readFileSync(join(existing, marker), 'utf8'))

  const installedSource =
    installed &&
    (home === undefined
      ? installed.source
      : personalSkillSource(home, installed.source ?? ''))

  const legacyCatalog =
    home &&
    catalogRoot &&
    installed?.source &&
    personalSkillSource(home, installed.source, catalogRoot)

  if (
    !installed ||
    (installedSource !== skill.source &&
      legacyCatalog !== skill.source &&
      (legacySource === undefined || installedSource !== legacySource))
  )
    throw new Error(
      `"${portablePath(target)}" belongs to a different skill source.`,
    )

  if (installed.sha256 !== digest(collectLocal(existing, 'installed', user))) {
    throw new Error(
      `"${portablePath(target)}" has local edits. Back it up before reinstalling.`,
    )
  }

  const unchanged = installed.sha256 === sha256

  if (
    !unchanged &&
    skill.revision !== undefined &&
    installed.revision === skill.revision
  ) {
    throw new Error(
      `Skill "${basename(target)}" changed under the installed revision. Restore its contents or publish a new version.`,
    )
  }

  return unchanged && skill.revision === installed.revision
    ? 'current'
    : 'update'
}

// Host routes keep the home's spelling. Destinations, staging and state use its resolved form.
// Project writes refuse links below the root and keep the spelled path, so a
// project uses its resolved root for both forms.
export function scopeDirectory(
  root: string,
  scope: SkillScope,
  home?: string,
): PathValue {
  if (scope === 'project') {
    const resolved = realpathSync(root)

    return { written: resolved, resolved }
  }

  const written = userHome(home)

  return { written, resolved: realpathSync(written) }
}

// The folder a personal selection resolves from. Requests and origins are
// routes from the home, read as anchorRoute describes.
export function selectionRoot(
  home: PathValue,
  selection: SkillSelection,
): string {
  if (selection.from !== undefined) return anchorPath(home, selection.from)

  return isLocalRequest(selection.request)
    ? anchorBase(home, selection.request.replace(/^\.\//, ''))
    : home.written
}

export type SkillRoute = { requested: string; destination: string }

export function relativePath(root: PathValue, path: string): string {
  const stored = anchorRoute(root, path)

  if (!statePath(stored))
    throw new UnsafeDestination(
      `Cannot record skill destination ${portablePath(path)} inside ${portablePath(root.written)}.`,
    )

  return stored
}

export function recordRoute(root: PathValue, route: SkillRoute): InstallPath {
  return {
    requested: relativePath(root, route.requested),
    destination: relativePath(root, route.destination),
  }
}

export function requestedBases(root: PathValue, scope: SkillScope): string[] {
  return [...new Set(hosts.flatMap((host) => [...skillDirs(host, scope)]))].map(
    (dir) => join(root.written, dir),
  )
}

export function decodeRoute(
  root: PathValue,
  scope: SkillScope,
  name: string,
  route: InstallPath,
): SkillRoute {
  const requested = join(root.written, route.requested)
  const destination = join(root.resolved, route.destination)

  if (
    basename(requested) !== name ||
    basename(destination) !== name ||
    !requestedBases(root, scope).includes(dirname(requested))
  ) {
    throw new Error(
      `Invalid recorded path for skill "${name}": ${portablePath(requested)} -> ${portablePath(destination)}.`,
    )
  }

  return { requested, destination }
}

export function skillRoute(
  root: PathValue,
  scope: SkillScope,
  requested: string,
): SkillRoute {
  const base = dirname(requested)
  const resolved = destinationBase(root, scope, base)
  const destination = join(resolved, basename(requested))

  if (stat(destination)?.isSymbolicLink()) {
    throw new UnsafeDestination(
      `Skill destination "${portablePath(requested)}" must be a real directory. Replace the link before running Atlas.`,
    )
  }

  return { requested, destination }
}

export function checkSkillRoute(
  root: PathValue,
  scope: SkillScope,
  route: SkillRoute,
): void {
  atlasDirectory(root.resolved)

  try {
    if (
      skillRoute(root, scope, route.requested).destination === route.destination
    )
      return
  } catch (error) {
    throw new Error(
      `Skill destination "${portablePath(route.requested)}" changed during reconciliation. Rerun the command.`,
      { cause: error },
    )
  }

  throw new Error(
    `Skill destination "${portablePath(route.requested)}" changed during reconciliation. Rerun the command.`,
  )
}

export function skillDestination(
  root: PathValue,
  scope: SkillScope,
  route: SkillRoute,
  files: string[],
): void {
  const user = scope === 'user'

  for (const file of files) {
    const requested = join(route.requested, file)
    const expected = join(route.destination, file)
    // Check both the host route and the exact physical location Atlas will write.
    const resolved = hostWritePath(root, requested, user)

    if (resolved !== expected) {
      throw new UnsafeDestination(
        `Skill resource ${portablePath(requested)} resolves to ${portablePath(resolved)} instead of ${portablePath(expected)}. Replace the link before running Atlas.`,
      )
    }
  }
}
