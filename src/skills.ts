import { createHash, randomUUID } from 'node:crypto'
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs'
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path'
import { bundledSkills } from '../packs/catalog.generated.ts'
import { resolvePack } from './catalog.ts'
import { isResourcePath, parseDescriptor } from './descriptor.ts'
import {
  listGithubEntries,
  readGithubFile,
  readGithubText,
  resolveGithubCommit,
  type GithubSource,
} from './github.ts'
import {
  packRequest,
  parseManifest,
  selectPack,
  skillSources,
} from './manifest.ts'
import {
  createFile,
  fileIdentity,
  readBytes,
  readOptional,
  replaceFile,
  stat,
  UnsafeDestination,
  writePath,
} from './files.ts'
import {
  anchorBase,
  anchorPath,
  anchorRoute,
  displayPath,
  localRequest,
  samePlace,
  type PathValue,
} from './paths.ts'
import {
  atlasDirectory,
  DestinationPlan,
  hostWritePath,
  planStateIgnore,
  validateAtlasState,
} from './destinations.ts'
import {
  allHosts,
  copilotHome,
  coverSkillDirs,
  detectHosts,
  legacyCodexSkillDirs,
  skillDirs,
  userHome,
} from './host-targets.ts'

import { hosts, type RegisteredHost } from './hosts.ts'
import {
  exchangeDirectories,
  renameDirectoryNoReplace,
} from './directory-exchange.ts'
import { type Diagnostic } from './project.ts'
import {
  SkillState,
  installPath,
  maxFiles,
  maxBytes,
  personalSelection,
  personalSkillSource,
  selectionDigest,
  skillLimitMessage,
  statePath,
  type InstallPath,
  type Skill,
  type SkillFile,
  type SkillHost,
  type SkillScope,
  type SkillSelection,
  type SkillPin,
} from './skill-state.ts'
export type { SkillHost, SkillScope } from './skill-state.ts'
type Options = {
  scope: SkillScope
  hosts?: SkillHost[] | 'all'
  dryRun?: boolean
  name?: string
  ref?: string
  path?: string
  home?: string
}
const marker = '.atlas-skill.json'

class UnsupportedSkillResource extends Error {}
class HardLinkedResource extends UnsupportedSkillResource {}

function collectLocal(
  directory: string,
  mode: 'source' | 'adopt' | 'installed' = 'source',
  user = false,
) {
  const files: SkillFile[] = []
  let bytes = 0
  function visit(dir: string, prefix = '') {
    const entries = readdirSync(dir, { withFileTypes: true })
    if (prefix && mode !== 'source' && entries.length === 0) {
      throw new UnsupportedSkillResource(
        `Unexpected empty skill directory "${dir}".`,
      )
    }
    for (const entry of entries) {
      const path = prefix + entry.name
      if (mode === 'installed' && path === marker) continue
      if (!isResourcePath(path) || path === marker || entry.name === '.git') {
        throw new UnsupportedSkillResource(`Invalid skill resource "${path}".`)
      }
      const location = join(dir, entry.name)
      if (entry.isDirectory()) visit(location, path + '/')
      else {
        const info = stat(location)
        if (!info?.isFile())
          throw new UnsupportedSkillResource(
            `Skill resource "${path}" must be a regular file. Links are unsupported.`,
          )
        if (user && info.nlink > 1)
          throw new HardLinkedResource(
            `Skill resource "${location}" has multiple hard links. Replace it with a standalone file.`,
          )
        bytes += info.size
        if (files.length >= maxFiles || bytes > maxBytes)
          throw new UnsupportedSkillResource(skillLimitMessage)
        files.push({
          path,
          bytes: readFileSync(location),
          executable: process.platform !== 'win32' && (info.mode & 0o111) !== 0,
        })
      }
    }
  }
  if (!stat(directory)?.isDirectory())
    throw new Error(`Skill directory "${directory}" must be a real directory.`)
  visit(directory)
  return files
}

async function collectGithub(
  source: GithubSource,
  commit: string,
  directory: string,
) {
  const files: SkillFile[] = []
  let bytes = 0
  async function visit(dir: string, prefix = '') {
    for (const entry of await listGithubEntries(source, commit, dir)) {
      const path = prefix + entry.name
      if (!isResourcePath(path) || path === marker || entry.name === '.git') {
        throw new Error(`Invalid GitHub skill resource "${path}".`)
      }
      const location = `${dir}/${entry.name}`
      if (entry.type === 'dir') await visit(location, path + '/')
      else if (entry.type === 'file') {
        if (files.length >= maxFiles) throw new Error(skillLimitMessage)
        const content = await readGithubFile(source, commit, location)
        bytes += content.length
        if (bytes > maxBytes) throw new Error(skillLimitMessage)
        files.push({ path, bytes: content, executable: false })
      } else {
        throw new Error(
          `GitHub skill resource "${path}" must be a regular file or directory. Links are unsupported.`,
        )
      }
    }
  }
  await visit(directory)
  return files
}

function selectResource<T extends { path: string }>(
  resources: readonly T[],
  name?: string,
): T {
  const matches =
    name === undefined
      ? resources
      : resources.filter((resource) => basename(resource.path) === name)
  const match = matches[0]
  if (!match)
    throw new Error(
      name
        ? `This pack has no skill named "${name}".`
        : 'This pack has no skills at the selected version.',
    )
  if (matches.length !== 1)
    throw new Error(
      `Select one skill with --name. Available: ${resources.map((item) => basename(item.path)).join(', ')}.`,
    )
  return match
}

function inactiveSkill(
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

function personalManifest(home: PathValue) {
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

async function loadSkill(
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

function skillName(files: SkillFile[]) {
  const root = files.find((file) => file.path === 'SKILL.md')
  if (!root) throw new Error('The skill directory is missing SKILL.md.')
  return declaredSkillName(root.bytes)
}

function declaredSkillName(bytes: Uint8Array) {
  const text = new TextDecoder('utf-8', { fatal: true })
    .decode(bytes)
    .replaceAll('\r\n', '\n')
  const frontmatter = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)?.[1]
  if (frontmatter === undefined)
    throw new Error('SKILL.md must start with YAML frontmatter.')
  const value = Bun.YAML.parse(frontmatter)
  if (
    !value ||
    typeof value !== 'object' ||
    !('name' in value) ||
    !('description' in value) ||
    typeof value.name !== 'string' ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.name) ||
    value.name.length > 64 ||
    typeof value.description !== 'string' ||
    !value.description.trim()
  ) {
    throw new Error(
      'SKILL.md needs a lowercase skill name and a nonempty description.',
    )
  }
  return value.name
}

function digest(files: SkillFile[]) {
  if (
    files.length > maxFiles ||
    files.reduce((bytes, file) => bytes + file.bytes.length, 0) > maxBytes
  ) {
    throw new UnsupportedSkillResource(skillLimitMessage)
  }
  const paths = new Set<string>()
  const hash = createHash('sha256')
  for (const file of [...files].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  )) {
    if (paths.has(file.path.toLowerCase()))
      throw new UnsupportedSkillResource(
        `Skill has conflicting resource paths at "${file.path}".`,
      )
    paths.add(file.path.toLowerCase())
    hash.update(
      JSON.stringify([
        file.path,
        process.platform !== 'win32' && file.executable,
        file.bytes.length,
      ]) + '\n',
    )
    hash.update(file.bytes)
  }
  return hash.digest('hex')
}

function verifiedUnmarked(directory: string, sha256: string, user: boolean) {
  return digest(collectLocal(directory, 'adopt', user)) === sha256
}

function hostUsesRoute(root: PathValue, route: SkillRoute, ids: SkillHost[]) {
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
    throw new Error(`Skill destination "${base}" must be a real directory.`)
  return destination
}

function planTarget(options: {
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
            `Cannot check unmanaged skill "${target}": ${errorMessage(error)}`,
            { cause: error },
          )
        }
        if (user && error instanceof HardLinkedResource) throw error
      }
    }
    throw new Error(
      `An unmanaged skill exists at "${target}". Move it aside before installing with Atlas.`,
    )
  }
  if (user && ownership.nlink > 1)
    throw new Error(
      `Skill ownership file at "${target}" has multiple hard links. Replace it with a standalone file.`,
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
    throw new Error(`"${target}" belongs to a different skill source.`)
  if (installed.sha256 !== digest(collectLocal(existing, 'installed', user))) {
    throw new Error(
      `"${target}" has local edits. Back it up before reinstalling.`,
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

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

// Host routes keep the home's spelling. Destinations, staging and state use its resolved form.
// Project writes refuse links below the root and keep the spelled path, so a
// project uses its resolved root for both forms.
function scopeDirectory(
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
function selectionRoot(home: PathValue, selection: SkillSelection) {
  if (selection.from !== undefined) return anchorPath(home, selection.from)
  return isLocalRequest(selection.request)
    ? anchorBase(home, selection.request.replace(/^\.\//, ''))
    : home.written
}

function isLocalRequest(request: string) {
  return request.startsWith('.') || isAbsolute(request)
}

function isHome(home: PathValue, path: string) {
  return path === home.written || path === home.resolved
}

const stagingPrefix = '.atlas-staging-'
const legacyStagingPrefix = '.atlas-skill-'
const transactionId =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/

type SkillRoute = { requested: string; destination: string }
type TreeEntry = {
  path: string
  identity: string
  mode: number
  digest?: string
}
type Tree = TreeEntry[]
type SkillTransaction = {
  name: string
  route: InstallPath
  staging: string
  backup: string
  identity?: string
  previous?: Tree
  cleaning?: true
  publication?: {
    tree: Tree
    source: string
    sha256: string
    revision?: string
    adopted: boolean
  }
  adoption?: { tree: Tree; source: string; sha256: string; revision?: string }
}
type Journal = { record: string; transaction: SkillTransaction }
type Recovery = Journal & {
  route: SkillRoute
  staging: string
  backup?: string
  published?: boolean
  adopted?: boolean
}

function relativePath(root: PathValue, path: string) {
  const stored = anchorRoute(root, path)
  if (!statePath(stored))
    throw new UnsafeDestination(
      `Cannot record skill destination ${path} inside ${root.written}.`,
    )
  return stored
}

function recordRoute(root: PathValue, route: SkillRoute): InstallPath {
  return {
    requested: relativePath(root, route.requested),
    destination: relativePath(root, route.destination),
  }
}

function requestedBases(root: PathValue, scope: SkillScope) {
  return [...new Set(hosts.flatMap((host) => [...skillDirs(host, scope)]))].map(
    (dir) => join(root.written, dir),
  )
}

function decodeRoute(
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
      `Invalid recorded path for skill "${name}": ${requested} -> ${destination}.`,
    )
  }
  return { requested, destination }
}

function skillRoute(root: PathValue, scope: SkillScope, requested: string) {
  const base = dirname(requested)
  const resolved = destinationBase(root, scope, base)
  const destination = join(resolved, basename(requested))
  if (stat(destination)?.isSymbolicLink()) {
    throw new UnsafeDestination(
      `Skill destination "${requested}" must be a real directory. Replace the link before running Atlas.`,
    )
  }
  return { requested, destination }
}

function checkSkillRoute(
  root: PathValue,
  scope: SkillScope,
  route: SkillRoute,
) {
  atlasDirectory(root.resolved)
  try {
    if (
      skillRoute(root, scope, route.requested).destination === route.destination
    )
      return
  } catch (error) {
    throw new Error(
      `Skill destination "${route.requested}" changed during reconciliation. Rerun the command.`,
      { cause: error },
    )
  }
  throw new Error(
    `Skill destination "${route.requested}" changed during reconciliation. Rerun the command.`,
  )
}

function skillDestination(
  root: PathValue,
  scope: SkillScope,
  route: SkillRoute,
  files: string[],
) {
  const user = scope === 'user'
  for (const file of files) {
    const requested = join(route.requested, file)
    const expected = join(route.destination, file)
    // Check both the host route and the exact physical location Atlas will write.
    const resolved = hostWritePath(root, requested, user)
    if (resolved !== expected) {
      throw new UnsafeDestination(
        `Skill resource ${requested} resolves to ${resolved} instead of ${expected}. Replace the link before running Atlas.`,
      )
    }
  }
}

function markerText({
  source,
  revision,
  sha256,
}: {
  source: string
  revision?: string
  sha256: string
}) {
  return JSON.stringify({ source, revision, sha256 }) + '\n'
}

function ownershipAt(target: string, user: boolean) {
  const path = join(target, marker)
  const info = stat(target)?.isDirectory() ? stat(path) : undefined
  if (!info || !info.isFile() || (user && info.nlink > 1)) return undefined
  return JSON.parse(readFileSync(path, 'utf8')) as {
    source?: string
    revision?: string
    sha256?: string
  } | null
}

function verifiedCopy(
  target: string,
  sha256: string | undefined,
  user: boolean,
) {
  if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256)) return false
  try {
    return digest(collectLocal(target, 'installed', user)) === sha256
  } catch (error) {
    if (error instanceof UnsupportedSkillResource) return false
    throw error
  }
}

function transactionDirectory(root: PathValue) {
  const state = atlasDirectory(root.resolved)
  const path = join(state, 'skill-transactions')
  writePath(root, path, false)
  if (stat(path) && !stat(path)?.isDirectory())
    throw new Error(`${path} must be a real directory.`)
  return path
}

function transactionPaths(
  root: PathValue,
  scope: SkillScope,
  route: SkillRoute,
  id: string,
) {
  const directory = transactionDirectory(root)
  const staging = join(
    dirname(route.destination),
    `${stagingPrefix}${basename(route.destination)}.${id}`,
  )
  return {
    record: join(directory, `${id}.json`),
    staging,
    backup: join(staging, 'previous'),
  }
}

function snapshot(path: string): Tree {
  const entries: Tree = []
  let bytes = 0
  let files = 0
  function visit(file: string, relative: string) {
    const info = stat(file)
    if (!info || (!info.isDirectory() && (!info.isFile() || info.nlink > 1))) {
      throw new Error(
        `Unexpected entry ${file} in skill transaction. Inspect it before running Atlas.`,
      )
    }
    const entry: TreeEntry = {
      path: relative,
      identity: fileIdentity(file)!,
      mode: info.mode,
    }
    entries.push(entry)
    if (
      info.isFile() &&
      (++files > maxFiles + 1 || (bytes += info.size) > maxBytes + 4096)
    ) {
      throw new Error(
        `Unexpected size of skill transaction at ${path}. Inspect it before running Atlas.`,
      )
    }
    if (info.isDirectory()) {
      for (const name of readdirSync(file).sort())
        visit(join(file, name), relative ? `${relative}/${name}` : name)
    } else {
      entry.digest = createHash('sha256')
        .update(readFileSync(file))
        .digest('hex')
    }
  }
  visit(path, '')
  return entries
}

function matchesTree(path: string, tree: Tree | undefined) {
  return (
    tree !== undefined &&
    fileIdentity(path) === tree[0]?.identity &&
    JSON.stringify(snapshot(path)) === JSON.stringify(tree)
  )
}

function validTree(tree: unknown): tree is Tree {
  return (
    Array.isArray(tree) &&
    tree.length > 0 &&
    tree.every(
      (entry, index) =>
        entry &&
        (index === 0 ? entry.path === '' : statePath(entry.path)) &&
        typeof entry.identity === 'string' &&
        Number.isInteger(entry.mode) &&
        (entry.digest === undefined || /^[a-f0-9]{64}$/.test(entry.digest)),
    )
  )
}

function readTransaction(file: string): SkillTransaction {
  const data = JSON.parse(readBytes(file)?.toString('utf8') ?? 'null')
  if (
    !data ||
    typeof data.name !== 'string' ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(data.name) ||
    !installPath(data.route) ||
    !statePath(data.staging) ||
    !statePath(data.backup) ||
    (data.identity !== undefined && typeof data.identity !== 'string') ||
    (data.previous !== undefined && !validTree(data.previous)) ||
    (data.cleaning !== undefined && data.cleaning !== true) ||
    [data.publication, data.adoption].some(
      (copy) =>
        copy !== undefined &&
        (!copy ||
          !validTree(copy.tree) ||
          typeof copy.source !== 'string' ||
          !/^[a-f0-9]{64}$/.test(copy.sha256)),
    )
  ) {
    throw new Error(
      `Cannot verify skill transaction record ${file}. Inspect it before running Atlas.`,
    )
  }
  return data
}

function transactionRecords(root: PathValue) {
  const directory = transactionDirectory(root)
  if (!stat(directory)) return []
  return readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .map((name) => join(directory, name))
}

function stageRoute(route: SkillRoute, stage: string): SkillRoute {
  return {
    requested: join(dirname(route.requested), basename(stage)),
    destination: stage,
  }
}

function planRecovery(
  root: PathValue,
  scope: SkillScope,
  destinations: DestinationPlan,
) {
  const user = scope === 'user'
  const recoveries: Recovery[] = []
  for (const record of transactionRecords(root)) {
    const id = basename(record, '.json')
    if (!transactionId.test(id))
      throw new Error(
        `Invalid skill transaction name ${record}. Inspect it before running Atlas.`,
      )
    const transaction = readTransaction(record)
    const route = decodeRoute(root, scope, transaction.name, transaction.route)
    const { staging, backup } = transactionPaths(root, scope, route, id)
    if (
      join(root.resolved, transaction.staging) !== staging ||
      join(root.resolved, transaction.backup) !== backup
    ) {
      throw new Error(
        `Unexpected paths in skill transaction ${record}. Inspect it before running Atlas.`,
      )
    }
    checkSkillRoute(root, scope, route)
    const stage = stageRoute(route, staging)
    destinations.add(stage.requested, stage.destination)
    skillDestination(root, scope, stage, [
      'staged/SKILL.md',
      'previous/SKILL.md',
    ])
    const entry = { record, transaction, route, staging }
    const recovery = inspectTransaction(entry, user)
    if (
      recovery.backup &&
      recoveries.some(
        (prior) =>
          prior.backup && prior.route.destination === route.destination,
      )
    ) {
      throw new Error(
        `Multiple interrupted backups exist for ${route.destination}. Restore the intended copy before running Atlas.`,
      )
    }
    recoveries.push(recovery)
  }
  return recoveries
}

function recoveryMessage(
  { transaction, staging, route, backup, published }: Recovery,
  dryRun: boolean,
) {
  if (transaction.adoption) {
    return `${dryRun ? 'Would verify' : 'Verified'} interrupted skill adoption at ${route.destination}. Rerun atlas skill add if the selection was not saved.`
  }
  if (published)
    return `${dryRun ? 'Would recover' : 'Recovered'} recorded skill publication at ${route.destination}.`
  return backup
    ? `${dryRun ? 'Would restore' : 'Restored'} interrupted skill backup to ${route.destination}.`
    : `${dryRun ? 'Would clean' : 'Cleaned'} recorded skill staging at ${staging}.`
}

function inspectTransaction(entry: Recovery, user: boolean): Recovery {
  const { record, transaction, staging, route } = entry
  const { destination } = route
  const fail = () =>
    new Error(
      `Unexpected or modified content in skill transaction ${record}. Inspect ${staging} and ${destination} for manual recovery.`,
    )
  if (transaction.adoption) {
    if (stat(staging)) throw fail()
    const { tree, source, sha256, revision } = transaction.adoption
    if (matchesTree(destination, tree)) return entry
    if (fileIdentity(destination) !== tree[0]?.identity) throw fail()
    const ownership = readBytes(join(destination, marker))
    const actual = snapshot(destination).filter(({ path }) => path !== marker)
    if (
      !ownership?.equals(
        Buffer.from(markerText({ source, revision, sha256 })),
      ) ||
      JSON.stringify(actual) !== JSON.stringify(tree)
    )
      throw fail()
    return { ...entry, adopted: true }
  }

  const { publication, previous, identity } = transaction
  const published =
    publication !== undefined && matchesTree(destination, publication.tree)
  if (
    publication &&
    fileIdentity(destination) === publication.tree[0]?.identity &&
    !published
  )
    throw fail()
  if (!stat(staging)) {
    if (publication && !transaction.cleaning) throw fail()
    return { ...entry, published }
  }
  if (!stat(staging)?.isDirectory() || fileIdentity(staging) !== identity)
    throw fail()
  const staged = join(staging, 'staged')
  const backup = join(staging, 'previous')
  const children = readdirSync(staging)
  if (children.some((name) => name !== 'staged' && name !== 'previous'))
    throw fail()
  if (
    children.includes('staged') &&
    !matchesTree(staged, published ? previous : publication?.tree)
  )
    throw fail()
  if (children.includes('previous') && !matchesTree(backup, previous))
    throw fail()
  if (children.includes('previous') && children.includes('staged') && published)
    throw fail()
  if (
    publication &&
    !transaction.cleaning &&
    (!published
      ? !children.includes('staged')
      : previous && children.length === 0)
  )
    throw fail()
  if (children.includes('previous') && !published) {
    if (stat(destination) || !children.includes('staged')) throw fail()
    return { ...entry, backup, published }
  }
  if (
    !published &&
    children.includes('staged') &&
    previous &&
    !matchesTree(destination, previous)
  )
    throw fail()
  if (published && !verifiedCopy(destination, publication.sha256, user))
    throw fail()
  return { ...entry, published }
}

function removeTree(path: string, tree: Tree) {
  // Remove only entries listed in the record. A concurrent addition prevents
  // rmdir from succeeding and remains available for manual recovery.
  for (const entry of [...tree].reverse()) {
    const file = join(path, entry.path)
    const info = stat(file)
    if (
      fileIdentity(file) !== entry.identity ||
      info?.mode !== entry.mode ||
      (entry.digest !== undefined &&
        (info.nlink !== 1 ||
          createHash('sha256').update(readFileSync(file)).digest('hex') !==
            entry.digest))
    )
      throw new Error(
        `Skill transaction entry ${file} changed. Inspect it for manual recovery.`,
      )
    if (entry.digest === undefined) rmdirSync(file)
    else rmSync(file)
  }
}

function cleanTransaction(root: PathValue, scope: SkillScope, entry: Recovery) {
  writePath(root, entry.staging, false)
  checkJournal(root, entry)
  const verified = inspectTransaction(
    { ...entry, backup: undefined, published: undefined, adopted: undefined },
    scope === 'user',
  )
  const { staging, transaction, route } = verified
  if (verified.backup) {
    checkSkillRoute(root, scope, route)
    if (stat(route.destination))
      throw new Error(
        `${route.destination} appeared during skill recovery. Rerun the command.`,
      )
    renameDirectoryNoReplace(verified.backup, route.destination)
  }
  if (stat(staging)) {
    transaction.cleaning = true
    replaceFile(entry.record, JSON.stringify(transaction) + '\n')
    const staged = join(staging, 'staged')
    const backup = join(staging, 'previous')
    if (fileIdentity(staging) !== transaction.identity) {
      throw new Error(
        `Skill staging directory ${staging} changed. Inspect it for manual recovery.`,
      )
    }
    if (stat(staged))
      removeTree(
        staged,
        (verified.published
          ? transaction.previous
          : transaction.publication?.tree)!,
      )
    if (verified.published && stat(backup))
      removeTree(backup, transaction.previous!)
    rmdirSync(staging)
  }
  if (!verified.published && !verified.adopted) removeJournal(root, entry)
}

function checkJournal(root: PathValue, { record, transaction }: Journal) {
  const path = writePath(root, record, false)
  if (JSON.stringify(readTransaction(path)) !== JSON.stringify(transaction)) {
    throw new Error(
      `Skill transaction ${record} changed. Inspect it before running Atlas.`,
    )
  }
  return path
}

function removeJournal(root: PathValue, entry: Journal) {
  rmSync(checkJournal(root, entry))
}

function recoverSkills(
  root: PathValue,
  scope: SkillScope,
  recoveries: Recovery[],
) {
  return recoveries.map((entry) => {
    checkSkillRoute(root, scope, entry.route)
    cleanTransaction(root, scope, entry)
    return recoveryMessage(entry, false)
  })
}

type InstallItem = SkillRoute & {
  action: 'install' | 'adopt' | 'current' | 'update'
  id?: string
  adopted: boolean
  identity?: string
  expected?: CopyPin
}
type ObsoleteCopy = SkillRoute & {
  removable: boolean
  skip?: string
  keepRecord?: boolean
  pin?: CopyPin
  identity?: string
}
type CopyPin = Pick<SkillPin, 'source' | 'revision' | 'sha256'>
type InstallPlan = {
  items: InstallItem[]
  obsolete: ObsoleteCopy[]
  paths: InstallPath[]
  summary: string
  legacySource?: string
  catalogRoot?: string
}

function checkObsolete(
  target: string,
  pin: CopyPin,
  home?: PathValue,
  options: {
    legacySource?: string
    catalogRoot?: string
  } = {},
) {
  try {
    const installed = ownershipAt(target, home !== undefined)
    if (
      !installed?.source ||
      installed.revision !== pin.revision ||
      installed.sha256 !== pin.sha256
    )
      return false
    const source =
      home === undefined
        ? installed.source
        : personalSkillSource(home, installed.source)
    const legacyCatalog =
      home &&
      options.catalogRoot &&
      personalSkillSource(home, installed.source, options.catalogRoot)
    return (
      (source === pin.source ||
        legacyCatalog === pin.source ||
        installed.source === options.legacySource) &&
      readOptional(join(target, marker)) ===
        markerText({
          source: installed.source,
          revision: installed.revision,
          sha256: pin.sha256,
        }) &&
      verifiedCopy(target, pin.sha256, home !== undefined)
    )
  } catch (error) {
    if (error instanceof SyntaxError) return false
    throw error
  }
}

function copyPin(pin: SkillPin, receipt: InstallPath): CopyPin {
  return receipt.sha256 === undefined
    ? pin
    : { source: pin.source, sha256: receipt.sha256, revision: receipt.revision }
}

function obsoleteRouteAvailable(
  root: PathValue,
  scope: SkillScope,
  route: SkillRoute,
) {
  try {
    return (
      skillRoute(root, scope, route.requested).destination === route.destination
    )
  } catch (error) {
    if (
      error instanceof UnsafeDestination ||
      (error as NodeJS.ErrnoException).code === 'ENOTDIR'
    )
      return false
    throw error
  }
}

function planInstall(options: {
  root: PathValue
  scope: SkillScope
  selected: SkillHost[]
  name: string
  skill: Skill
  sha256: string
  previous: SkillPin | undefined
  recoveries: Recovery[]
  destinations: DestinationPlan
  machineHosts?: SkillHost[]
  legacySource?: string
  catalogRoot?: string
  adoptRecorded?: boolean
}): InstallPlan {
  const {
    root,
    scope,
    selected,
    name,
    skill,
    sha256,
    previous,
    recoveries,
    destinations,
    machineHosts,
    legacySource,
    catalogRoot,
  } = options
  const user = scope === 'user'
  const recorded =
    previous?.paths?.map((path) => ({
      ...path,
      ...decodeRoute(root, scope, name, path),
    })) ?? []
  const items: InstallItem[] = []
  const paths: InstallPath[] = []
  const resources = [...skill.files.map((file) => file.path), marker]
  for (const dir of coverSkillDirs(selected, scope)) {
    const route = skillRoute(root, scope, join(root.written, dir, name))
    destinations.add(route.requested, route.destination)
    skillDestination(root, scope, route, resources)
    const recovery = recoveries.find(
      (entry) => entry.route.destination === route.destination,
    )
    const existing = recovery?.backup ?? route.destination
    const identity = fileIdentity(existing)
    const action = planTarget({
      target: route.destination,
      skill,
      sha256,
      home: user ? root : undefined,
      restored: recovery?.backup,
      legacySource,
      catalogRoot,
    })
    const sameRoute = (copy: SkillRoute) =>
      copy.requested === route.requested &&
      copy.destination === route.destination
    const receipt = recorded.find(
      (copy) =>
        sameRoute(copy) &&
        copy.identity !== undefined &&
        copy.identity === identity,
    )
    const recoveredCopy = recovery?.published
      ? recovery.transaction.publication
      : recovery?.adopted
        ? recovery.transaction.adoption
        : undefined
    const lockedCopy =
      receipt?.identity === undefined ? undefined : copyPin(previous!, receipt)
    // A portable lock can identify the exact copy to adopt, but cannot prove who created it.
    // Older Atlas versions omitted routes for copies they adopted.
    const adoptionPin =
      options.adoptRecorded &&
      action === 'current' &&
      previous &&
      (!previous.paths?.length || recorded.some(sameRoute)) &&
      !recoveredCopy &&
      !lockedCopy
        ? previous
        : undefined
    const expected = recoveredCopy ?? lockedCopy ?? adoptionPin
    const authorized =
      expected !== undefined &&
      checkObsolete(existing, expected, user ? root : undefined, options)
    if (action === 'update' && !authorized) {
      throw new Error(
        `Atlas did not record publishing or adopting ${route.destination}. Move the existing skill aside before installing this version.`,
      )
    }
    const adopted =
      action === 'adopt' ||
      (adoptionPin !== undefined && authorized) ||
      (action !== 'install' &&
        (recovery?.transaction.publication?.adopted ??
          (recovery?.adopted || receipt?.adopted || false)))
    const item = {
      ...route,
      action,
      adopted,
      identity: authorized ? identity : undefined,
      expected,
    }
    if (action !== 'current') {
      const id = randomUUID()
      const { staging } = transactionPaths(root, scope, route, id)
      const stage = stageRoute(route, staging)
      destinations.add(stage.requested, stage.destination)
      skillDestination(
        root,
        scope,
        stage,
        resources.map((file) => join('staged', file)),
      )
      items.push({ ...item, id })
    } else {
      items.push(item)
    }
  }

  const obsolete: ObsoleteCopy[] = []
  const candidates = new Map<
    string,
    { route: SkillRoute & InstallPath; pin: CopyPin }
  >(
    recorded.map((route) => [
      route.destination,
      { route, pin: copyPin(previous!, route) },
    ]),
  )
  for (const recovery of recoveries) {
    if (recovery.transaction.name !== name) continue
    const candidate = publicationCandidate(recovery)
    if (candidate) candidates.set(candidate.route.destination, candidate)
  }
  for (const { route, pin } of candidates.values()) {
    if (items.some(({ destination }) => destination === route.destination))
      continue
    const backup = recoveries.find(
      (entry) => entry.route.destination === route.destination,
    )?.backup
    const retired = planRetirement({
      root,
      scope,
      route,
      pin,
      destinations,
      machineHosts,
      backup,
      legacySource,
      catalogRoot,
    })
    if (!retired) continue
    if (retired.keepRecord) {
      paths.push({
        ...recordRoute(root, route),
        identity: route.identity,
        adopted: route.adopted,
        sha256: pin.sha256,
        revision: pin.revision,
      })
    }
    obsolete.push(retired)
  }

  const summary = items
    .map(
      ({ requested, destination, action }) =>
        `${action}: ${requested === destination ? destination : `${requested} -> ${destination}`}`,
    )
    .join('\n')
  return { items, summary, obsolete, paths, legacySource, catalogRoot }
}

function publicationCandidate(recovery: Recovery) {
  const publication = recovery.published && recovery.transaction.publication
  if (!publication) return
  const route = {
    ...recovery.route,
    adopted: publication.adopted,
    identity: publication.tree[0]!.identity,
  }
  return { route, pin: publication }
}

function planRetirement(options: {
  root: PathValue
  scope: SkillScope
  route: SkillRoute & { adopted?: boolean; identity?: string }
  pin: CopyPin
  destinations: DestinationPlan
  machineHosts?: SkillHost[]
  backup?: string
  legacySource?: string
  catalogRoot?: string
}): ObsoleteCopy | undefined {
  const { root, scope, route, pin, destinations, machineHosts, backup } =
    options
  if (machineHosts && !hostUsesRoute(root, route, machineHosts)) {
    // Copies for other machines confer no cleanup authority here.
    if (stat(route.destination))
      destinations.add(route.requested, route.destination)
    return {
      ...route,
      removable: false,
      keepRecord: true,
      skip: 'no selected host on this machine uses it',
    }
  }
  if (!obsoleteRouteAvailable(root, scope, route)) {
    return { ...route, removable: false, skip: 'its recorded route changed' }
  }
  destinations.add(route.requested, route.destination)
  const existing = backup ?? route.destination
  if (!stat(existing)) return
  const sameDirectory =
    route.identity !== undefined && route.identity === fileIdentity(existing)
  if (route.adopted)
    return {
      ...route,
      removable: false,
      keepRecord: sameDirectory,
      skip: 'it was adopted',
    }

  const removable =
    sameDirectory &&
    checkObsolete(
      existing,
      pin,
      scope === 'user' ? root : undefined,
      options,
    ) === true
  return { ...route, removable, pin }
}

type BeforeSkillPublish = (staged: string, target: string) => void
type PublicationHooks = {
  exchange?: typeof exchangeDirectories
  rename?: (from: string, to: string) => void
  beforeNoReplace?: (target: string) => void
  afterAdopt?: () => void
}

function applyInstall(options: {
  root: PathValue
  scope: SkillScope
  plan: InstallPlan
  name: string
  skill: Skill
  sha256: string
  beforePublish?: BeforeSkillPublish
  hooks?: PublicationHooks
}) {
  const { root, scope, plan, name, skill, sha256, beforePublish, hooks } =
    options
  const user = scope === 'user'
  const exchange = hooks?.exchange ?? exchangeDirectories
  const rename = hooks?.rename ?? renameSync
  const publish = (from: string, to: string) => {
    hooks?.beforeNoReplace?.(to)
    ;(hooks?.rename ?? renameDirectoryNoReplace)(from, to)
  }
  const copy = { source: skill.source, revision: skill.revision, sha256 }
  const ownership = markerText(copy)
  const completed: Journal[] = []
  for (const item of plan.items) {
    const base = dirname(item.destination)
    const remember = (identity?: string) =>
      plan.paths.push({
        ...recordRoute(root, item),
        identity,
        adopted: item.adopted || undefined,
        sha256: identity === undefined ? undefined : sha256,
        revision: identity === undefined ? undefined : skill.revision,
      })
    const check = () => {
      checkSkillRoute(root, scope, item)
      const action = planTarget({
        target: item.destination,
        skill,
        sha256,
        home: user ? root : undefined,
        legacySource: plan.legacySource,
        catalogRoot: plan.catalogRoot,
      })
      if (
        action !== item.action ||
        (item.identity !== undefined &&
          (fileIdentity(item.destination) !== item.identity ||
            !checkObsolete(
              item.destination,
              item.expected!,
              user ? root : undefined,
              plan,
            )))
      ) {
        throw new Error(
          `Skill destination "${item.requested}" changed during installation. Rerun the command.`,
        )
      }
    }
    check()
    if (item.action === 'current') {
      remember(item.identity)
      continue
    }
    const { record, staging, backup } = transactionPaths(
      root,
      scope,
      item,
      item.id!,
    )
    const staged = join(staging, 'staged')
    const transaction: SkillTransaction = {
      name,
      route: recordRoute(root, item),
      staging: relativePath(root, staging),
      backup: relativePath(root, backup),
    }
    if (
      stat(staging) ||
      !createFile(record, JSON.stringify(transaction) + '\n')
    ) {
      throw new Error(
        `Skill transaction path already exists at ${staging} or ${record}. Rerun the command.`,
      )
    }
    if (item.action === 'adopt') {
      transaction.adoption = { tree: snapshot(item.destination), ...copy }
      if (
        !verifiedUnmarked(item.destination, sha256, user) ||
        !matchesTree(item.destination, transaction.adoption.tree)
      ) {
        throw new Error(
          `Skill at ${item.requested} changed during adoption. Inspect ${record} before retrying.`,
        )
      }
      replaceFile(record, JSON.stringify(transaction) + '\n')
      checkSkillRoute(root, scope, item)
      if (
        !matchesTree(item.destination, transaction.adoption.tree) ||
        !createFile(join(item.destination, marker), ownership)
      ) {
        throw new Error(
          `Skill ownership at ${item.requested} changed during adoption. Inspect ${record} before retrying.`,
        )
      }
      hooks?.afterAdopt?.()
      inspectTransaction({ record, transaction, route: item, staging }, user)
      remember(transaction.adoption.tree[0]!.identity)
      completed.push({ record, transaction })
      continue
    }

    let moved = false
    try {
      mkdirSync(base, { recursive: true })
      mkdirSync(staging)
      transaction.identity = fileIdentity(staging)!
      replaceFile(record, JSON.stringify(transaction) + '\n')
      mkdirSync(staged)
      for (const file of skill.files) {
        const target = join(staged, file.path)
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, file.bytes, {
          flag: 'wx',
          mode: file.executable ? 0o755 : 0o644,
        })
        if (process.platform !== 'win32' && file.executable)
          chmodSync(target, 0o755)
      }
      writeFileSync(join(staged, marker), ownership, { flag: 'wx' })
      if (
        !verifiedCopy(staged, sha256, user) ||
        readOptional(join(staged, marker)) !== ownership
      ) {
        throw new Error(
          `Skill staging at ${staging} changed. Inspect ${record} before retrying.`,
        )
      }
      transaction.publication = {
        tree: snapshot(staged),
        ...copy,
        adopted: item.adopted,
      }
      if (item.action === 'update') {
        transaction.previous = snapshot(item.destination)
        check()
      }
      replaceFile(record, JSON.stringify(transaction) + '\n')
      beforePublish?.(staged, item.destination)
      check()
      inspectTransaction({ record, transaction, route: item, staging }, user)
      if (!matchesTree(staged, transaction.publication.tree) || stat(backup)) {
        throw new Error(
          `Skill staging at ${staging} changed during publication. Inspect its transaction before retrying.`,
        )
      }
      checkSkillRoute(root, scope, item)
      if (item.action === 'update') {
        if (exchange(staged, item.destination)) {
          remember(transaction.publication.tree[0]!.identity)
          completed.push({ record, transaction })
          continue
        }
        rename(item.destination, backup)
        moved = true
      }
      publish(staged, item.destination)
      moved = false
      remember(transaction.publication.tree[0]!.identity)
      completed.push({ record, transaction })
    } finally {
      if (moved) {
        if (stat(item.destination)) {
          throw new Error(
            `Skill destination ${item.destination} appeared during publication. Inspect the recorded backup at ${backup}.`,
          )
        }
        inspectTransaction({ record, transaction, route: item, staging }, user)
        publish(backup, item.destination)
      }
      if (transaction.identity)
        cleanTransaction(root, scope, {
          record,
          transaction,
          route: item,
          staging,
        })
      else removeJournal(root, { record, transaction })
    }
  }
  return completed
}

function obsoleteMessage(copy: ObsoleteCopy, dryRun: boolean) {
  if (copy.skip)
    return `Left recorded skill copy at ${copy.destination} because ${copy.skip}.`
  if (!copy.removable)
    return `Left obsolete skill copy at ${copy.destination} because it has local edits or its ownership could not be verified.`
  return dryRun
    ? `Would remove obsolete skill copy ${copy.destination}`
    : `Removed obsolete skill copy at ${copy.destination}.`
}

function removeObsolete(
  root: PathValue,
  scope: SkillScope,
  plan: Pick<
    InstallPlan,
    'items' | 'obsolete' | 'legacySource' | 'catalogRoot'
  >,
) {
  for (const item of plan.items) checkSkillRoute(root, scope, item)
  return plan.obsolete.flatMap((copy) => {
    if (copy.skip) return [obsoleteMessage(copy, false)]
    checkSkillRoute(root, scope, copy)
    if (!stat(copy.destination)) return []
    const removable =
      copy.removable &&
      copy.identity === fileIdentity(copy.destination) &&
      checkObsolete(
        copy.destination,
        copy.pin!,
        scope === 'user' ? root : undefined,
        plan,
      ) === true
    if (removable) {
      checkSkillRoute(root, scope, copy)
      const tree = snapshot(copy.destination)
      if (
        !matchesTree(copy.destination, tree) ||
        !checkObsolete(
          copy.destination,
          copy.pin!,
          scope === 'user' ? root : undefined,
          plan,
        )
      ) {
        return [obsoleteMessage({ ...copy, removable: false }, false)]
      }
      removeTree(copy.destination, tree)
    }
    return [obsoleteMessage({ ...copy, removable }, false)]
  })
}

function exactSelection(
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

export async function installSkill(
  root: string,
  request: string,
  options: Options,
  beforePublish?: BeforeSkillPublish,
  hooks?: PublicationHooks,
) {
  const scope = scopeDirectory(root, options.scope, options.home)
  const ledger = new SkillState(scope, options.scope)
  if (options.dryRun) {
    const { plan } = await prepareInstall(root, request, options, scope, ledger)
    const { recoveries, install } = plan()
    return [
      ...recoveries.map((entry) => recoveryMessage(entry, true)),
      install.summary,
      ...install.obsolete.map((copy) => obsoleteMessage(copy, true)),
    ].join('\n')
  }
  // Read atlas.json and load the skill under the manifest lock and then the
  // skill lock, the order every writer uses, so an upgrade cannot change a
  // source between this read and the publish.
  return withManifestLock(scope, options.scope === 'user', () =>
    ledger.withWrite(async () => {
      const { plan, home, name, sha256 } = await prepareInstall(
        root,
        request,
        options,
        scope,
        ledger,
      )
      const { state, savedHosts, recoveries, install, chosen, selection } =
        plan()
      const ignore = planStateIgnore(scope.resolved, home !== undefined)
      const { pin, text } = ledger.encode(chosen, sha256, selection)
      ignore?.()
      const recovered = recoverSkills(scope, options.scope, recoveries)
      ledger.cache(pin, text)
      const completed = applyInstall({
        root: scope,
        scope: options.scope,
        plan: install,
        name,
        skill: chosen,
        sha256,
        beforePublish,
        hooks,
      })
      const obsolete = removeObsolete(scope, options.scope, install)
      ledger.write({
        selections: {
          ...state.selections,
          [name]: {
            ...selection,
            hosts: savedHosts,
            fixedHosts:
              savedHosts.length > 0 ? selection.fixedHosts : undefined,
          },
        },
        pins: { ...state.pins, [name]: { ...pin, paths: install.paths } },
      })
      finishTransactions(
        scope,
        completed,
        recoveries.filter((entry) => entry.transaction.name === name),
      )
      return [...recovered, install.summary, ...obsolete].join('\n')
    }),
  )
}

// The same lock Project takes for atlas.json, created with the state folder when needed.
async function withManifestLock<T>(
  scope: PathValue,
  user: boolean,
  action: () => Promise<T>,
) {
  validateAtlasState(scope.resolved, user)
  const directory = atlasDirectory(scope.resolved)
  const created = !stat(directory)
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const lock = join(directory, '.write-lock')
  try {
    mkdirSync(lock)
  } catch (error) {
    if (stat(lock)) {
      const label = user ? '~/.atlas/.write-lock' : '.atlas/.write-lock'
      throw new Error(
        `Atlas has a write lock. Wait for the active command to finish. If it was interrupted, confirm no Atlas process is writing, remove ${label}, then rerun your command.`,
      )
    }
    throw error
  }
  const identity = fileIdentity(lock)
  try {
    return await action()
  } finally {
    if (stat(directory)?.isDirectory() && fileIdentity(lock) === identity)
      rmdirSync(lock)
    // A refused install leaves no state folder behind when it made one only for its locks.
    if (
      created &&
      stat(directory)?.isDirectory() &&
      readdirSync(directory).length === 0
    )
      rmdirSync(directory)
  }
}

async function prepareInstall(
  root: string,
  request: string,
  options: Options,
  scope: PathValue,
  ledger: SkillState,
) {
  const home = options.scope === 'user' ? scope : undefined
  const manifest = home === undefined ? undefined : personalManifest(home)
  const machineHosts =
    home === undefined
      ? undefined
      : (manifest?.hosts ??
        detectHosts(home.written, process.env.PATH ?? '', root, options.home))
  const hosts =
    options.hosts === 'all'
      ? allHosts
      : (options.hosts ?? machineHosts ?? allHosts)
  if (hosts.length === 0)
    throw new Error(
      'No user hosts detected. Run atlas hosts --scope user or select a host with --host.',
    )
  const catalog =
    manifest?.sources &&
    !request.startsWith('.') &&
    !isAbsolute(request) &&
    !request.startsWith('https://') &&
    Object.hasOwn(manifest.sources, request.split('/')[0]!)
  const sourceRoot = catalog ? home!.written : root
  const skill = await loadSkill(sourceRoot, request, options, home)
  const name = skillName(skill.files)
  const sha256 = digest(skill.files)
  const next = exactSelection(
    sourceRoot,
    request,
    skill,
    options,
    home !== undefined && options.hosts === undefined ? [] : hosts,
    home,
  )
  const respelling = await recordedSpelling(
    migrateSkillState(ledger.read(), home, manifest !== undefined),
    {
      name,
      skill,
      next,
      options,
      root,
      scope,
      home,
    },
  )

  function plan() {
    const raw = ledger.read()
    const state = migrateSkillState(raw, home, manifest !== undefined)
    const previous = Object.hasOwn(state.selections, name)
      ? state.selections[name]
      : undefined
    const oldPin = Object.hasOwn(state.pins, name)
      ? state.pins[name]
      : undefined
    const respelled =
      respelling !== undefined && oldPin?.source === respelling.recorded
    const chosen = respelled ? { ...skill, source: respelling.source } : skill
    const selection = respelled ? respelling.selection : next
    if (oldPin && oldPin.source !== chosen.source && !respelled)
      throw new Error(
        `Skill "${name}" is already declared from a different source.`,
      )
    if (
      oldPin &&
      skill.revision !== undefined &&
      oldPin.revision === skill.revision &&
      oldPin.sha256 !== sha256
    ) {
      throw new Error(
        `Skill "${name}" changed under the locked revision. Restore the content or publish a new version.`,
      )
    }
    const savedHosts =
      selection.hosts.length === 0 || previous?.hosts.length === 0
        ? []
        : [...new Set([...(previous?.hosts ?? []), ...selection.hosts])].sort()
    const selected =
      savedHosts.length === 0
        ? [...new Set([...hosts, ...selection.hosts])]
        : savedHosts
    const destinations = new DestinationPlan(scope)
    const recoveries = planRecovery(scope, options.scope, destinations)
    const install = planInstall({
      root: scope,
      scope: options.scope,
      selected,
      name,
      skill: chosen,
      sha256,
      previous: oldPin,
      recoveries,
      destinations,
      machineHosts:
        home !== undefined && savedHosts.length === 0
          ? machineHosts
          : undefined,
      legacySource: raw.pins[name]?.source,
      catalogRoot:
        home === undefined
          ? undefined
          : selection.from === undefined
            ? home.written
            : anchorPath(home, selection.from),
    })
    reserveRecoveryTargets(recoveries, [install], destinations)
    return { state, savedHosts, recoveries, install, chosen, selection }
  }

  return { plan, home, name, sha256 }
}

// The same folder or catalog reached through another spelling is the same
// source. A local request keeps its recorded spelling. A pack request keeps its
// recorded source name and origin, at the new version, only while they still
// reach the same place. Otherwise Atlas records the new request.
async function recordedSpelling(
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

// Hold the skill write lock for a scope, as skill add and sync do.
export function withSkillWriteLock<T>(
  root: string,
  scope: SkillScope,
  home: string | undefined,
  action: () => Promise<T>,
) {
  return new SkillState(scopeDirectory(root, scope, home), scope).withWrite(
    action,
  )
}

// Where a recorded skill source route points. Personal routes follow anchorRoute,
// and project routes are relative to the project.
function locateSource(
  root: string,
  scope: PathValue,
  user: boolean,
  route: string,
) {
  return user ? anchorPath(scope, route) : resolve(root, route)
}

// Two skill sources are the same when their skill folders are the same place,
// even when they reach it through different catalog roots.
function sameSkillSource(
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

function reserveRecoveryTargets(
  recoveries: Recovery[],
  installs: InstallPlan[],
  destinations: DestinationPlan,
) {
  const planned = new Set(
    installs.flatMap(({ items, obsolete }) =>
      [...items, ...obsolete].map(({ destination }) => destination),
    ),
  )
  for (const { backup, route } of recoveries) {
    if (backup && !planned.has(route.destination))
      destinations.add(route.requested, route.destination)
  }
}

function finishTransactions(
  root: PathValue,
  completed: Journal[],
  recoveries: Recovery[],
) {
  for (const entry of recoveries) {
    if (entry.published || entry.adopted) completed.push(entry)
  }
  for (const journal of completed) removeJournal(root, journal)
}

function migrateSkillState(
  raw: ReturnType<SkillState['read']>,
  home?: PathValue,
  hasProfile = false,
) {
  if (home === undefined) return raw
  const selections = { ...raw.selections }
  const pins = { ...raw.pins }
  for (const [name, selection] of Object.entries(selections)) {
    const pin = Object.hasOwn(pins, name) ? pins[name] : undefined
    if (!pin || pin.selection !== selectionDigest(selection)) continue
    const migrated = personalSelection(home, selection)
    if (hasProfile && !migrated.fixedHosts) migrated.hosts = []
    selections[name] = migrated
    pins[name] = {
      ...pin,
      source: personalSkillSource(home, pin.source, selection.from),
      selection: selectionDigest(migrated),
    }
  }
  return { ...raw, selections, pins }
}

export async function prepareSkillSync(
  root: string,
  scopeType: SkillScope,
  home?: string,
  offline = false,
) {
  const scope = scopeDirectory(root, scopeType, home)
  const ledger = new SkillState(scope, scopeType)
  const raw = ledger.read()
  const user = scopeType === 'user'
  const manifest = user ? personalManifest(scope) : undefined
  const active = user
    ? (manifest?.hosts ??
      detectHosts(scope.written, process.env.PATH ?? '', root, home))
    : undefined
  const state = migrateSkillState(
    raw,
    user ? scope : undefined,
    manifest !== undefined,
  )
  const migrationMessage = raw.foreignRoutes
    ? 'Skipped legacy skill paths outside this home.'
    : ''
  const skipped: { message: string; routes: SkillRoute[] }[] = []
  const installs: {
    name: string
    skill: Skill
    sha256: string
    pin: SkillPin
    text: string
    hosts: SkillHost[]
    machineHosts?: SkillHost[]
    catalogRoot?: string
  }[] = []
  for (const [name, selection] of Object.entries(state.selections)) {
    const pin = Object.hasOwn(state.pins, name) ? state.pins[name] : undefined
    if (!pin || pin.selection !== selectionDigest(selection)) {
      throw new Error(
        `Missing or stale lock for skill "${name}". Rerun atlas skill add with its pinned source.`,
      )
    }
    const skip = inactiveSkill(name, selection, active)
    if (skip) {
      skipped.push({
        message: skip,
        routes: (pin.paths ?? []).map((path) =>
          decodeRoute(scope, scopeType, name, path),
        ),
      })
      continue
    }
    const cached = ledger.cached(pin)
    if (!cached && offline && pin.source.startsWith('github:')) {
      throw new Error(
        `No verified cached copy of skill "${name}". Run atlas sync online first.`,
      )
    }
    const sourceRoot = user ? selectionRoot(scope, selection) : root
    const loaded =
      cached ??
      (await loadSkill(
        sourceRoot,
        selection.request,
        {
          scope: scopeType,
          hosts: selection.hosts,
          name: selection.name,
          ref: selection.ref,
          path: selection.path,
        },
        user ? scope : undefined,
      ))
    // A source recorded under another spelling of the same place is the same source. Keep the recorded spelling.
    const skill =
      loaded.source !== pin.source &&
      sameSkillSource(pin.source, loaded.source, (route) =>
        locateSource(root, scope, user, route),
      )
        ? { ...loaded, source: pin.source }
        : loaded
    const sha256 = digest(skill.files)
    if (
      skillName(skill.files) !== name ||
      skill.source !== pin.source ||
      skill.revision !== pin.revision ||
      sha256 !== pin.sha256
    ) {
      throw new Error(
        `Skill "${name}" differs from its lock. Restore the pinned source or rerun atlas skill add to select a new version.`,
      )
    }
    const { pin: fetched, text } = ledger.encode(skill, sha256, selection)
    if (fetched.cache !== pin.cache)
      throw new Error(
        `Skill "${name}" resources differ from the locked bundle.`,
      )
    const selectionIsPortable =
      user && (manifest !== undefined || selection.hosts.length === 0)
    const selectedHosts = selectionIsPortable ? active! : selection.hosts
    const selected =
      selection.fixedHosts && active
        ? active.filter((id) => selection.hosts.includes(id))
        : selectedHosts
    installs.push({
      name,
      skill,
      sha256,
      pin,
      text,
      hosts: selected,
      machineHosts:
        selectionIsPortable || selection.fixedHosts ? active : undefined,
      catalogRoot: user ? sourceRoot : undefined,
    })
  }

  function validate(destinations = new DestinationPlan(scope)) {
    if (JSON.stringify(ledger.read()) !== JSON.stringify(raw)) {
      throw new Error(
        'Skill selections changed during sync. Rerun the command.',
      )
    }
    const recoveries = planRecovery(scope, scopeType, destinations)
    for (const { routes } of skipped) {
      for (const route of routes) {
        if (stat(route.destination))
          destinations.add(route.requested, route.destination)
      }
    }
    const copies = installs.map((item) => ({
      ...item,
      plan: planInstall({
        root: scope,
        scope: scopeType,
        selected: item.hosts,
        name: item.name,
        skill: item.skill,
        sha256: item.sha256,
        previous: item.pin,
        recoveries,
        destinations,
        machineHosts: item.machineHosts,
        legacySource: raw.pins[item.name]?.source,
        catalogRoot: item.catalogRoot,
        adoptRecorded: true,
      }),
    }))
    const retiredPublications = recoveries.flatMap((entry) => {
      if (Object.hasOwn(state.selections, entry.transaction.name)) return []
      const candidate = publicationCandidate(entry)
      if (!candidate) return []
      const retired = planRetirement({
        root: scope,
        scope: scopeType,
        ...candidate,
        destinations,
        machineHosts: active,
      })
      return retired ? [retired] : []
    })
    reserveRecoveryTargets(
      recoveries,
      copies.map(({ plan }) => plan),
      destinations,
    )
    return { recoveries, copies, retiredPublications }
  }

  return {
    preview(prepared: ReturnType<typeof validate>) {
      return [
        migrationMessage,
        ...skipped.map(({ message }) => message),
        ...prepared.recoveries.map((entry) => recoveryMessage(entry, true)),
        ...prepared.copies.flatMap(({ plan }) => [
          plan.summary,
          ...plan.obsolete.map((copy) => obsoleteMessage(copy, true)),
        ]),
        ...prepared.retiredPublications.map((copy) =>
          obsoleteMessage(copy, true),
        ),
      ]
        .filter(Boolean)
        .join('\n')
    },
    withWrite<T>(action: () => Promise<T>) {
      return ledger.withWrite(action)
    },
    validate,
    apply(prepared: ReturnType<typeof validate>) {
      const recovered = recoverSkills(scope, scopeType, prepared.recoveries)
      const completed = prepared.copies.flatMap(
        ({ plan, name, skill, sha256, pin, text }) => {
          ledger.cache(pin, text)
          return applyInstall({
            root: scope,
            scope: scopeType,
            plan,
            name,
            skill,
            sha256,
          })
        },
      )
      const obsolete = prepared.copies.flatMap(({ plan }) =>
        removeObsolete(scope, scopeType, plan),
      )
      obsolete.push(
        ...removeObsolete(scope, scopeType, {
          items: [],
          obsolete: prepared.retiredPublications,
        }),
      )
      const pins = { ...state.pins }
      for (const { name, pin, plan } of prepared.copies)
        pins[name] = { ...pin, paths: plan.paths }
      if (JSON.stringify(state.selections) !== JSON.stringify(raw.selections))
        ledger.write({ selections: state.selections, pins })
      else if (
        raw.legacyRoutes ||
        JSON.stringify(pins) !== JSON.stringify(raw.pins)
      )
        ledger.writePins(pins, state.selections)
      finishTransactions(
        scope,
        completed,
        prepared.recoveries.filter(
          ({ transaction, adopted }) =>
            !adopted || Object.hasOwn(state.selections, transaction.name),
        ),
      )
      return [
        migrationMessage,
        ...skipped.map(({ message }) => message),
        ...recovered,
        ...prepared.copies.map(({ plan }) => plan.summary),
        ...obsolete,
      ]
        .filter(Boolean)
        .join('\n')
    },
  }
}

export function skillDiagnostics(
  directory: string,
  scope: SkillScope,
  selected: SkillHost[],
  home?: string,
): Diagnostic[] {
  const root = scopeDirectory(
    directory,
    scope,
    scope === 'user' ? directory : undefined,
  )
  const ledger = new SkillState(root, scope)
  const diagnostics: Diagnostic[] = []
  const label = (file: string) =>
    displayPath(root, file, scope === 'user' ? '~/' : '')
  if (stat(ledger.writeLock)) {
    diagnostics.push({
      ok: false,
      level: 'fail',
      file: label(ledger.writeLock),
      message:
        'Atlas has a skill write lock. Confirm no Atlas process is writing before removing the lock.',
    })
  }
  for (const record of transactionRecords(root)) {
    diagnostics.push({
      ok: true,
      level: 'warn',
      file: label(record),
      message:
        'Recorded skill transaction needs manual review if sync cannot recover it.',
    })
  }
  const bases = [
    ...requestedBases(root, scope),
    ...(scope === 'user' && selected.includes('codex')
      ? legacyCodexSkillDirs(root.written, home)
      : []),
    ...(scope === 'user' && selected.includes('copilot')
      ? [join(copilotHome(root.written, home), 'skills')]
      : []),
  ]
  const stagingLocations = [
    ...bases.map((base) => ({ base, prefix: stagingPrefix })),
    ...[...new Set(bases.map(dirname))].flatMap((base) => [
      { base, prefix: legacyStagingPrefix },
      { base, prefix: stagingPrefix },
    ]),
  ]
  const scanned = new Set<string>()
  for (const { base: requested, prefix } of stagingLocations) {
    let base
    try {
      base = writePath(root, requested, scope === 'user')
      if (!stat(base)?.isDirectory()) continue
    } catch (error) {
      if (
        !(error instanceof UnsafeDestination) &&
        (error as NodeJS.ErrnoException).code !== 'ENOTDIR'
      )
        throw error
      continue
    }
    const key = JSON.stringify([base, prefix])
    if (scanned.has(key)) continue
    scanned.add(key)
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue
      diagnostics.push({
        ok: true,
        level: 'warn',
        file: label(join(requested, entry.name)),
        message: 'Skill staging directory needs manual review.',
      })
    }
  }

  const state = ledger.read()
  const profile = scope === 'user' ? personalManifest(root) : undefined
  if (state.foreignRoutes)
    diagnostics.push({
      ok: true,
      level: 'warn',
      file: '~/.atlas/atlas.skills.lock.json',
      message: 'Skipped legacy skill paths outside this home.',
    })
  for (const name of Object.keys(state.selections)) {
    const pin = Object.hasOwn(state.pins, name) ? state.pins[name] : undefined
    const selection = state.selections[name]!
    const skip = inactiveSkill(
      name,
      selection,
      scope === 'user' ? selected : undefined,
    )
    if (skip) {
      diagnostics.push({
        ok: true,
        level: 'warn',
        file: '~/.atlas/atlas.skills.json',
        message: skip,
      })
      continue
    }
    const currentDirs =
      scope === 'project' ? coverSkillDirs(selection.hosts, scope) : undefined
    for (const path of pin?.paths ?? []) {
      if (
        path.adopted &&
        currentDirs &&
        !currentDirs.includes(dirname(path.requested))
      )
        continue
      const route = decodeRoute(root, scope, name, path)
      const file = join(route.destination, 'SKILL.md')
      if (
        scope === 'user' &&
        (selection.hosts.length === 0 || selection.fixedHosts || profile) &&
        !hostUsesRoute(root, route, selected)
      ) {
        diagnostics.push({
          ok: true,
          level: 'warn',
          file: label(file),
          message:
            'Skipped recorded skill path because no selected host on this machine uses it.',
        })
        continue
      }
      try {
        checkSkillRoute(root, scope, route)
        if (stat(file)?.isFile()) continue
        diagnostics.push({
          ok: false,
          level: 'fail',
          file: label(file),
          message: `Skill "${name}" is missing from its recorded install path. Run atlas sync.`,
        })
      } catch (error) {
        diagnostics.push({
          ok: false,
          level: 'fail',
          file: label(file),
          message: errorMessage(error),
        })
      }
    }
  }
  return [
    ...diagnostics,
    ...duplicateSkillDiagnostics(root, scope, selected, state, home),
  ]
}

function duplicateSkillDiagnostics(
  root: PathValue,
  scope: SkillScope,
  selected: SkillHost[],
  state: ReturnType<SkillState['read']>,
  home?: string,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  const scanned = new Map<string, { name: string; file: string }[]>()
  const duplicates = new Map<string, { hosts: string[]; files: Set<string> }>()
  const label = (file: string) =>
    displayPath(root, file, scope === 'user' ? '~/' : '')

  function names(path: string) {
    if (!stat(path)) return []
    const physical = realpathSync(path)
    const cached = scanned.get(physical)
    if (cached) return cached
    const found = []
    if (stat(physical)?.isDirectory()) {
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith(stagingPrefix))
          continue
        const file = join(path, entry.name, 'SKILL.md')
        const info = stat(file)
        if (!info) continue
        if (!info.isFile()) {
          diagnostics.push({
            ok: true,
            level: 'warn',
            file: label(file),
            message:
              'Malformed skill metadata. SKILL.md must be a regular file.',
          })
          continue
        }
        const bytes = readFileSync(file)
        try {
          found.push({
            name: declaredSkillName(bytes),
            file: join(physical, entry.name, 'SKILL.md'),
          })
        } catch (error) {
          diagnostics.push({
            ok: true,
            level: 'warn',
            file: label(file),
            message: `Malformed skill metadata. ${errorMessage(error)}`,
          })
        }
      }
    }
    scanned.set(physical, found)
    return found
  }

  const selections = Object.values(state.selections)
  const active =
    scope === 'project' && selections.length > 0
      ? new Set(selections.flatMap(({ hosts }) => hosts))
      : new Set(selected)
  for (const host of hosts as readonly RegisteredHost[]) {
    if (!active.has(host.id) || host.id === 'amp' || host.id === 'opencode')
      continue
    const paths = [
      ...[
        ...skillDirs(host, scope),
        ...(host.additionalSkillDirs?.[scope] ?? []),
      ].map((dir) => join(root.written, dir)),
      ...(host.id === 'codex' && scope === 'user'
        ? legacyCodexSkillDirs(root.written, home)
        : []),
      ...(host.id === 'copilot' && scope === 'user'
        ? [join(copilotHome(root.written, home), 'skills')]
        : []),
    ]
    const byName = new Map<string, Set<string>>()
    for (const path of new Set(paths)) {
      for (const { name, file } of names(path)) {
        const declared = Object.hasOwn(state.selections, name)
          ? state.selections[name]
          : undefined
        if (
          scope === 'project' &&
          declared &&
          !declared.hosts.includes(host.id)
        )
          continue
        const files = byName.get(name) ?? new Set<string>()
        files.add(file)
        byName.set(name, files)
      }
    }
    for (const [name, files] of byName) {
      if (files.size < 2) continue
      const copies = duplicates.get(name) ?? {
        hosts: [],
        files: new Set<string>(),
      }
      copies.hosts.push(host.name)
      for (const file of files) copies.files.add(file)
      duplicates.set(name, copies)
    }
  }
  for (const [name, copies] of duplicates) {
    const pin = Object.hasOwn(state.pins, name) ? state.pins[name] : undefined
    const recorded = new Set(
      pin?.paths?.map((path) => join(root.resolved, path.destination)),
    )
    const deliberate =
      pin !== undefined &&
      [...copies.files].every(
        (file) =>
          recorded.has(dirname(file)) &&
          checkObsolete(
            dirname(file),
            pin,
            scope === 'user' ? root : undefined,
          ),
      )
    const files = [...copies.files].map(label).sort()
    const message = `${copies.hosts.join(', ')} can read duplicate copies of skill "${name}" from ${files.join(', ')}.`
    diagnostics.push({
      ok: true,
      level: deliberate ? 'info' : 'warn',
      file: files[0]!,
      message,
    })
  }
  return diagnostics
}
