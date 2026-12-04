import { join, dirname, basename } from 'node:path'
import { realpathSync } from 'node:fs'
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
  inside,
  isAccessDenied,
  readLookupMessage,
} from '../files/index.ts'
import { type CommandScope } from '../output/index.ts'
import { hosts, skillDirs, userHome } from '../hosts/index.ts'
import {
  type SkillHost,
  type SkillScope,
  type SkillSelection,
  statePath,
  type InstallPath,
} from './state/index.ts'

import { isLocalRequest } from './sources.ts'
import { marker } from './resources.ts'
import { checkCopyFolder } from './copy-obstruction.ts'
import { errorCode } from './link-walk.ts'
import { unresolvedMessage } from './path-forms.ts'
import { isUnsearchableFolder } from './retirement/host-folders.ts'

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

export class SkillHostNotDirectory extends Error {}

function destinationBase(
  scope: PathValue,
  scopeType: SkillScope,
  base: string,
) {
  const destination = writePath(scope, base, scopeType === 'user')
  const entry = stat(destination)

  if (entry && !entry.isDirectory())
    throw new SkillHostNotDirectory(
      `Skill destination "${portablePath(base)}" must be a real directory.`,
    )

  return destination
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
  return resolveSkillRoute(root, scope, requested).route
}

function resolveSkillRoute(
  root: PathValue,
  scope: SkillScope,
  requested: string,
): { route: SkillRoute; entry: ReturnType<typeof stat> } {
  const base = dirname(requested)
  const resolved = destinationBase(root, scope, base)
  const destination = join(resolved, basename(requested))

  const entry = stat(destination)

  if (entry?.isSymbolicLink()) {
    throw new UnsafeDestination(
      `Skill destination "${portablePath(requested)}" must be a real directory. Replace the link before running Atlas.`,
    )
  }

  return { route: { requested, destination }, entry }
}

export function skillInstallRoute(
  root: PathValue,
  requested: string,
  options: CommandScope & {
    recordedDestinations: readonly string[]
    rerunAdd?: boolean | undefined
  },
): SkillRoute {
  let target: ReturnType<typeof resolveSkillRoute>

  try {
    target = resolveSkillRoute(root, options.scope, requested)
  } catch (error) {
    if (options.scope === 'user' && isAccessDenied(error)) {
      // The host folder can resolve even though Atlas cannot stat its child.
      const base = dirname(requested)
      const path = isUnsearchableFolder(base) ? base : requested

      throw new UnsafeDestination(readLookupMessage(path, 'directory'), {
        cause: error,
      })
    }

    if (errorCode(error) !== 'ENAMETOOLONG') throw error

    throw new UnsafeDestination(unresolvedMessage(requested, 'ENAMETOOLONG'), {
      cause: error,
    })
  }

  const { route, entry } = target

  checkCopyFolder(route.destination, entry, {
    recorded: options.recordedDestinations.includes(route.destination),
    flags: options.flags,
    rerunAdd: options.rerunAdd,
  })

  return route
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

// The skill copy paths sync checks at a destination: the skill's files in
// their bundle order, followed by the ownership file.
export function skillResources(files: readonly { path: string }[]): string[] {
  return [...files.map((file) => file.path), marker]
}

export function skillDestination(
  root: PathValue,
  scope: SkillScope,
  route: SkillRoute,
  files: string[],
  options: { inspectMarker?: boolean } = {},
): void {
  const user = scope === 'user'

  for (const file of files) {
    const below = entriesBelow(route.destination, file)

    // The install plan reads the marker entry without following the link.
    // It can keep that copy or stop, and never writes through the link.
    if (options.inspectMarker && file === marker && below.link) continue

    // Nothing exists below a file, and a new version may turn the file into
    // a folder, so Atlas checks the path up to that file.
    const checked = below.file ?? file
    const requested = join(route.requested, checked)
    const expected = join(route.destination, checked)
    // Check both the host route and the exact physical location Atlas will write.
    const resolved = hostWritePath(root, requested, user)

    // A case-insensitive or normalizing disk spells an existing entry its
    // own way. Without a link below the copy's folder, that spelling names
    // the same entry inside the copy.
    const sameEntry = !below.link && inside(route.destination, resolved)

    if (resolved !== expected && !sameEntry) {
      throw new UnsafeDestination(
        `Skill resource ${portablePath(requested)} resolves to ${portablePath(resolved)} instead of ${portablePath(expected)}. Replace the link before running Atlas.`,
      )
    }
  }
}

// The existing entries on the way from a copy's folder to one of its files:
// whether one is a link, and the first file that stands where the path needs
// a folder.
function entriesBelow(
  destination: string,
  file: string,
): { link: boolean; file?: string } {
  const parts = file.split(/[\\/]/)
  let current = destination

  for (const [index, part] of parts.entries()) {
    current = join(current, part)
    const info = stat(current)

    if (!info) return { link: false }
    if (info.isSymbolicLink()) return { link: true }
    if (!info.isDirectory() && index < parts.length - 1)
      return { link: false, file: parts.slice(0, index + 1).join('/') }
  }

  return { link: false }
}
