import {
  type SkillSelection,
  type SkillHost,
  type Skill,
  SkillState,
  type SkillScope,
} from './state/index.ts'
import {
  type PathValue,
  validateAtlasState,
  writePath,
  readBytes,
  stat,
  anchorRoute,
  localRequest,
  anchorPath,
  samePlace,
} from '../files/index.ts'
import { join, resolve, relative, sep, basename, isAbsolute } from 'node:path'
import {
  parseManifest,
  packRequest,
  skillSources,
  selectPack,
} from '../manifest/index.ts'
import { readFileSync, realpathSync } from 'node:fs'
import { type Options, selectResource } from './load.ts'
import {
  isResourcePath,
  resolvePack,
  parseDescriptor,
} from '../catalog/index.ts'
import { resolveGithubCommit, readGithubText } from '../github/index.ts'
import { collectGithub, collectLocal } from './resources.ts'
import { bundledSkills } from '../../packs/catalog.generated.ts'
import { selectionRoot, scopeDirectory } from './routes.ts'

export function inactiveSkill(
  name: string,
  selection: SkillSelection,
  active?: SkillHost[],
) {
  if (
    active &&
    selection.fixedHosts &&
    !selection.hosts.some((host) => active.includes(host))
  ) {
    return `Skipped ${name}: its hosts (${selection.hosts.join(', ')}) are not active on this machine.`
  }
}

export function personalManifest(home: PathValue) {
  validateAtlasState(home.resolved, true)
  const file = writePath(home, join(home.resolved, '.atlas/atlas.json'), true)
  const bytes = readBytes(file)
  return (
    bytes &&
    parseManifest(bytes.toString('utf8'), '~/.atlas/atlas.json', 'user')
  )
}

function readProjectManifest(root: string) {
  const candidates = [
    join(root, 'atlas.json'),
    join(root, '.atlas', 'atlas.json'),
  ].filter((path) => stat(path))
  const file = candidates[0]
  if (candidates.length > 1)
    throw new Error(
      'Reconcile root and legacy atlas.json before selecting a skill.',
    )
  if (!file) return undefined
  if (!stat(file)?.isFile())
    throw new Error('atlas.json must be a regular file.')
  return parseManifest(readFileSync(file, 'utf8'), 'atlas.json')
}

export async function loadSkill(
  root: string,
  request: string,
  options: Options,
  home?: PathValue,
): Promise<Skill> {
  if (request.startsWith('https://')) {
    if (!options.ref || !options.path || !isResourcePath(options.path)) {
      throw new Error(
        'For a GitHub skill, provide --ref and --path to its skill directory.',
      )
    }
    const source = { repo: request, ref: options.ref }
    const commit = await resolveGithubCommit(source)
    return {
      files: await collectGithub(source, commit, options.path),
      source: `github:${request}:${options.path}`,
      revision: commit,
    }
  }
  if (options.ref !== undefined || options.path !== undefined)
    throw new Error('--ref and --path apply to direct GitHub skill sources.')
  if (isLocalRequest(request)) {
    const path = resolve(root, request)
    // Keep the spelled folder names, including links, so later runs compute the same source.
    const sourcePath =
      home === undefined
        ? relative(root, path).split(sep).join('/') || '.'
        : anchorRoute(home, path)
    return { files: collectLocal(path), source: `path:${sourcePath}` }
  }

  const { name, version } = packRequest(request)
  const personal = home !== undefined && isHome(home, root) ? home : undefined
  const manifest = personal
    ? personalManifest(personal)
    : readProjectManifest(root)
  const pinned =
    manifest && Object.hasOwn(manifest.packs, name)
      ? manifest.packs[name]
      : undefined
  if (!name.includes('/')) {
    const pack = resolvePack(
      name,
      version ?? (typeof pinned === 'string' ? pinned : undefined),
    )
    const entry = selectResource(
      bundledSkills.filter(
        (skill) => skill.pack === pack.name && skill.version === pack.version,
      ),
      options.name,
    )
    return {
      source: `atlas:${name}/skills/${basename(entry.path)}`,
      revision: pack.version,
      files: entry.files.map((file) => ({
        path: file.path,
        bytes: Buffer.from(file.data, 'base64'),
        executable: file.executable,
      })),
    }
  }

  const [alias, packName] = name.split('/')
  if (
    !alias ||
    !packName ||
    !manifest?.sources ||
    !Object.hasOwn(manifest.sources, alias)
  ) {
    throw new Error(`Configure the source for "${name}" in atlas.json.`)
  }
  // Skills read the skills route of a split source.
  const sources = skillSources(manifest.sources)!
  const source = sources[alias]!
  const pinnedVersion = typeof pinned === 'string' ? pinned : pinned?.version
  // Skills read a personal catalog from the home's resolved path under either
  // manifest schema: schema 1 as earlier versions did, schema 2 by its one reading.
  const sourceRoot = personal?.resolved ?? root
  const selected =
    version ??
    pinnedVersion ??
    (await selectPack(sourceRoot, sources, name)).pack.version
  const descriptorPath = `${packName}/${selected}.json`
  const catalog = (spec: string) => resolve(sourceRoot, spec)
  const raw =
    typeof source === 'string'
      ? readFileSync(join(catalog(source), descriptorPath), 'utf8')
      : await readGithubText(source, source.ref, descriptorPath)
  const descriptor = parseDescriptor(raw, descriptorPath)
  if (descriptor.name !== packName || descriptor.version !== selected)
    throw new Error(`Identity mismatch in ${descriptorPath}.`)
  const skill = selectResource(
    descriptor.resources.filter((resource) => resource.kind === 'skill'),
    options.name,
  )
  if (typeof source !== 'string') {
    return {
      files: await collectGithub(
        source,
        source.ref,
        `${packName}/${skill.path}`,
      ),
      source: `github:${source.repo}:${source.path ?? ''}:${packName}/${skill.path}`,
      revision: `${selected}@${source.ref}`,
    }
  }
  const pack = realpathSync(join(catalog(source), packName))
  const directory = join(pack, skill.path)
  const relativeDirectory = relative(pack, realpathSync(directory))
  if (
    relativeDirectory === '..' ||
    relativeDirectory.startsWith(`..${sep}`) ||
    isAbsolute(relativeDirectory)
  ) {
    throw new Error('Skill directory must be inside its pack directory.')
  }
  const sourcePath =
    home === undefined ? source : anchorRoute(home, catalog(source))
  return {
    files: collectLocal(directory),
    source: `catalog:${sourcePath}:${packName}/${skill.path}`,
    revision: selected,
  }
}

export function isLocalRequest(request: string) {
  return request.startsWith('.') || isAbsolute(request)
}

function isHome(home: PathValue, path: string) {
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
        ? relative(root, absolute).split(sep).join('/')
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
      options.options,
      home,
    )
    if (sameSkillSource(reached.source, skill.source, locate))
      return { recorded: pin.source, source: pin.source, selection: kept }
  } catch {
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
) {
  const uses = new Map<string, string[]>()
  for (const [name, selection] of Object.entries(
    new SkillState(scopeDirectory(root, scope, home), scope).read().selections,
  )) {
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
) {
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
) {
  return user ? anchorPath(scope, route) : resolve(root, route)
}

// Two skill sources are the same when their skill folders are the same place,
// even when they reach it through different catalog roots.
export function sameSkillSource(
  first: string,
  second: string,
  locate: (route: string) => string,
) {
  const folder = (source: string) => {
    if (source.startsWith('path:')) return locate(source.slice(5))
    if (!source.startsWith('catalog:')) return undefined
    const separator = source.lastIndexOf(':')
    return join(locate(source.slice(8, separator)), source.slice(separator + 1))
  }
  const one = folder(first)
  const other = folder(second)
  return one !== undefined && other !== undefined && samePlace(one, other)
}
