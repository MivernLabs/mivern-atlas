import { join, resolve, relative, isAbsolute } from 'node:path'
import {
  type PathValue,
  validateAtlasState,
  writePath,
  readStateText,
  anchorRoute,
  localRequest,
  portablePath,
  anchorPath,
  samePlace,
} from '../files/index.ts'
import {
  parseManifest,
  invalidManifestJson,
  packRequest,
  type Manifest,
} from '../manifest/index.ts'
import { checkGithubInterrupt } from '../github/index.ts'
import {
  type SkillSelection,
  type SkillHost,
  type Skill,
  SkillState,
  skillStateLabel,
  type SkillScope,
} from './state/index.ts'
import { loadSkill, type Options } from './load.ts'
import { selectionRoot, scopeDirectory } from './routes.ts'

export function personalManifest(home: PathValue): {
  manifest: Manifest | undefined
  label: string
} {
  validateAtlasState(home.resolved, true)
  const file = writePath(home, join(home.resolved, '.atlas/atlas.json'), true)

  const label = skillStateLabel(home, 'user', file)

  const text = readStateText(
    file,
    (cause) => invalidManifestJson(label, cause),
    label,
  )

  return {
    manifest:
      text === undefined ? undefined : parseManifest(text, label, 'user'),
    label,
  }
}

export function isLocalRequest(request: string): boolean {
  return request.startsWith('.') || isAbsolute(request)
}

export function isHome(home: PathValue, path: string): boolean {
  return path === home.written || path === home.resolved
}

export function exactSelection(
  root: string,
  request: string,
  skill: Skill,
  options: Options,
  hosts: SkillHost[],
  home?: PathValue,
): SkillSelection {
  const selection: SkillSelection = {
    request,
    hosts: [...new Set(hosts)].sort(),
  }

  if (home !== undefined && options.hosts !== undefined)
    selection.fixedHosts = true
  if (options.name !== undefined) selection.name = options.name
  if (options.path !== undefined) selection.path = options.path

  if (request.startsWith('https://')) {
    selection.ref = skill.revision
  } else if (isLocalRequest(request)) {
    const absolute = resolve(root, request)

    const route =
      home === undefined
        ? portablePath(relative(root, absolute))
        : anchorRoute(home, absolute)

    selection.request = localRequest(route)
  } else {
    const { name } = packRequest(request)
    selection.request = `${name}@${skill.revision?.split('@')[0]}`

    if (home !== undefined && !isHome(home, root) && name.includes('/'))
      selection.from = anchorRoute(home, root)
  }

  return selection
}

// The same folder or catalog reached through another spelling is the same
// source. A local request keeps its recorded spelling. A pack request keeps its
// recorded source name and origin, at the new version, only while they still
// reach the same place. Otherwise Atlas records the new request.
export async function recordedSpelling(
  state: ReturnType<SkillState['read']>,
  options: {
    name: string
    skill: Skill
    next: SkillSelection
    options: Options
    root: string
    scope: PathValue
    home?: PathValue
  },
) {
  const { name, skill, next, root, scope, home } = options

  const previous = Object.hasOwn(state.selections, name)
    ? state.selections[name]
    : undefined

  const pin = Object.hasOwn(state.pins, name) ? state.pins[name] : undefined

  const locate = (route: string) =>
    locateSource(root, scope, home !== undefined, route)

  if (
    !previous ||
    !pin ||
    pin.source === skill.source ||
    !sameSkillSource(pin.source, skill.source, locate)
  )
    return undefined

  // A directory request and a catalog request lock different revision data, so
  // switching between them records the new request, as its lock expects.
  if (isLocalRequest(previous.request) !== isLocalRequest(next.request)) {
    return { recorded: pin.source, source: skill.source, selection: next }
  }

  if (isLocalRequest(previous.request)) {
    return {
      recorded: pin.source,
      source: pin.source,
      selection: { ...next, request: previous.request, from: previous.from },
    }
  }

  const request = `${packRequest(previous.request).name}@${packRequest(next.request).version}`
  const kept = { ...next, request, from: previous.from }

  try {
    const reached = await loadSkill(
      home ? selectionRoot(home, kept) : root,
      request,
      { ...options.options, projectRoot: root },
      home,
    )

    if (sameSkillSource(reached.source, skill.source, locate))
      return { recorded: pin.source, source: pin.source, selection: kept }
  } catch (error) {
    // Ctrl+C stops the command here, before the install writes anything.
    checkGithubInterrupt()

    if (error instanceof Error && error.name === 'AbortError') throw error
    // The recorded source name or origin is gone, so the new request is recorded instead.
  }

  return { recorded: pin.source, source: skill.source, selection: next }
}

// The skills, by name, that read each source alias of the manifest Atlas would
// write: the personal manifest in user scope, the project manifest otherwise.
export function skillSourceUses(
  root: string,
  scope: SkillScope,
  home?: string,
): Map<string, string[]> {
  return catalogSkillUses(
    new SkillState(scopeDirectory(root, scope, home), scope).read().selections,
  )
}

export function catalogSkillUses(
  selections: Record<string, SkillSelection>,
): Map<string, string[]> {
  const uses = new Map<string, string[]>()

  for (const [name, selection] of Object.entries(selections)) {
    if (
      selection.from !== undefined ||
      isLocalRequest(selection.request) ||
      selection.request.startsWith('https://')
    )
      continue

    const alias = packRequest(selection.request).name.split('/')

    if (alias.length === 2)
      uses.set(alias[0]!, [...(uses.get(alias[0]!) ?? []), name])
  }

  return uses
}

// Whether a skill selection uses this source alias, or a skill lock record reads its route.
export function skillsUseSource(
  root: string,
  scope: SkillScope,
  home: string | undefined,
  alias: string,
  route: string,
): boolean {
  if ((skillSourceUses(root, scope, home).get(alias)?.length ?? 0) > 0)
    return true

  const pins = new SkillState(scopeDirectory(root, scope, home), scope).read()
    .pins

  return Object.values(pins).some(({ source }) =>
    source.startsWith(`catalog:${route}:`),
  )
}

// Where a recorded skill source route points. Personal routes follow anchorRoute,
// and project routes are relative to the project.
export function locateSource(
  root: string,
  scope: PathValue,
  user: boolean,
  route: string,
): string {
  return user ? anchorPath(scope, route) : resolve(root, route)
}

// A pack version can move a skill to another folder. The same skill name from
// the same pack and catalog at a new version is an update, not a different source.
// At the same version, a different folder stays a different source.
export function movedPackSkill(
  previous: SkillSelection | undefined,
  next: SkillSelection,
  sources: { recorded: string; loaded: string },
  locate: (route: string) => string,
): boolean {
  const packName = (request: string) =>
    isLocalRequest(request) || request.startsWith('https://')
      ? undefined
      : packRequest(request).name

  if (
    previous === undefined ||
    packName(previous.request) === undefined ||
    packName(previous.request) !== packName(next.request) ||
    packRequest(previous.request).version ===
      packRequest(next.request).version ||
    previous.from !== next.from
  )
    return false

  const origin = (source: string) => {
    const separator = source.lastIndexOf(':')
    const catalog = source.slice(0, separator)

    return {
      catalog,
      pack: source.slice(separator + 1).split('/')[0],
      folder: catalog.startsWith('catalog:')
        ? locate(catalog.slice(8))
        : undefined,
    }
  }

  const recorded = origin(sources.recorded)
  const loaded = origin(sources.loaded)

  const sameCatalog =
    recorded.catalog === loaded.catalog ||
    (recorded.folder !== undefined &&
      loaded.folder !== undefined &&
      samePlace(recorded.folder, loaded.folder))

  return sameCatalog && recorded.pack === loaded.pack
}

// The local folder a skill source reads: a directory source or a skill in a
// local catalog. GitHub sources have none.
export function sourceFolder(
  source: string,
  locate: (route: string) => string,
): string | undefined {
  if (source.startsWith('path:')) return locate(source.slice(5))
  if (!source.startsWith('catalog:')) return undefined

  const separator = source.lastIndexOf(':')

  return join(locate(source.slice(8, separator)), source.slice(separator + 1))
}

// Two skill sources are the same when their skill folders are the same place,
// even when they reach it through different catalog roots.
export function sameSkillSource(
  first: string,
  second: string,
  locate: (route: string) => string,
): boolean {
  const one = sourceFolder(first, locate)
  const other = sourceFolder(second, locate)

  return one !== undefined && other !== undefined && samePlace(one, other)
}
