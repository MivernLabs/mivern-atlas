import { basename, join, resolve, relative } from 'node:path'
import {
  type PathValue,
  statForRead,
  anchorRoute,
  portablePath,
  samePlace,
  readStateText,
} from '../files/index.ts'
import {
  bundledSkills,
  isResourcePath,
  resolvePack,
  packDescriptor,
} from '../catalog/index.ts'
import {
  resolveGithubCommit,
  readGithubText,
  type GithubSource,
} from '../github/index.ts'
import { type OnProgress } from '../output/index.ts'
import {
  parseManifest,
  invalidManifestJson,
  packRequest,
  skillSources,
  selectPack,
} from '../manifest/index.ts'
import {
  checkLocalCatalog,
  readLocalSkillDescriptor,
  loadLocalCatalogSkill,
} from './local-catalog.ts'
import { skillFolderConflicts } from './resource-selection.ts'
import { collectGithub, collectLocal } from './resources.ts'
import { personalManifest, isLocalRequest, isHome } from './sources.ts'
import { type SkillScope, type SkillHost, type Skill } from './state/index.ts'

export class OfflineSkillError extends Error {
  constructor(message = 'Skill requires network access.') {
    super(message)
    this.name = 'OfflineSkillError'
  }
}

export type Options = {
  scope: SkillScope
  hosts?: SkillHost[] | 'all'
  dryRun?: boolean
  offline?: boolean
  name?: string
  ref?: string
  path?: string
  home?: string
  projectRoot?: string
  onProgress?: OnProgress | undefined
}

export class SkillResourceMissing extends Error {}

export function selectResource<T extends { path: string }>(
  resources: readonly T[],
  name?: string,
): T {
  const matches =
    name === undefined
      ? resources
      : resources.filter((resource) => basename(resource.path) === name)

  const match = matches[0]

  if (!match)
    throw new SkillResourceMissing(
      name
        ? `This pack has no skill named "${name}".`
        : 'This pack has no skills at the selected version.',
    )

  if (matches.length !== 1) {
    const [conflict] = skillFolderConflicts(matches)

    if (conflict) throw conflict

    throw new Error(
      `Select one skill with --name. Available: ${resources.map((item) => basename(item.path)).join(', ')}.`,
    )
  }

  return match
}

function readProjectManifest(root: string, projectRoot = root) {
  const current = samePlace(root, projectRoot)

  const candidates = ['atlas.json', '.atlas/atlas.json'].map((route) => {
    const path = join(root, route)

    return { path, label: current ? route : portablePath(path) }
  })

  const files = candidates.flatMap(({ path, label }) => {
    const entry = statForRead(path)

    return entry === undefined ? [] : [{ path, label, entry }]
  })

  const [file, legacy] = files

  if (file && legacy)
    throw new Error(
      `Both ${file.label} and ${legacy.label} exist. Reconcile the files before selecting a skill.`,
    )
  if (!file) return { manifest: undefined, label: candidates[0]!.label }

  const { label, path } = file

  if (!file.entry.isFile()) throw new Error(`${label} must be a regular file.`)

  const text = readStateText(
    path,
    (cause) => invalidManifestJson(label, cause),
    label,
  )

  return {
    manifest: text === undefined ? undefined : parseManifest(text, label),
    label,
  }
}

// The folder of a sourced pack in a local catalog, which holds the source
// folder of each skill the pack request selects. It is undefined for a
// bundled pack or a GitHub catalog. It reads the manifest as loadSkill does,
// and throws when that manifest does not name the source.
export function localPackFolder(
  root: string,
  request: string,
  home?: PathValue,
): string | undefined {
  const { name } = packRequest(request)
  const [alias, packName] = name.split('/')

  if (!packName) return undefined

  const personal = home !== undefined && isHome(home, root) ? home : undefined

  const { manifest, label } = personal
    ? personalManifest(personal)
    : readProjectManifest(root)

  if (!alias || !manifest?.sources || !Object.hasOwn(manifest.sources, alias))
    throw new Error(`Configure the source for "${name}" in ${label}.`)

  const source = skillSources(manifest.sources)![alias]!

  return typeof source === 'string'
    ? join(resolve(personal?.resolved ?? root, source), packName)
    : undefined
}

export async function loadSkill(
  root: string,
  request: string,
  options: Options,
  home?: PathValue,
  catalog?: { latest?: true; source?: GithubSource },
): Promise<Skill> {
  if (request.startsWith('https://')) {
    if (options.offline) throw new OfflineSkillError()

    if (!options.ref || !options.path || !isResourcePath(options.path)) {
      throw new Error(
        'For a GitHub skill, provide --ref and --path to its skill directory.',
      )
    }

    const { path, ref } = options
    const source = { repo: request, ref }

    const progress = () =>
      options.onProgress?.([`Downloading the ${basename(path)} skill`])

    const commit = await resolveGithubCommit(source, undefined, progress)

    return {
      files: await collectGithub(source, commit, path, progress),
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
        ? portablePath(relative(root, path)) || '.'
        : anchorRoute(home, path)

    return { files: collectLocal(path), source: `path:${sourcePath}` }
  }

  const { name, version } = packRequest(request)

  // A personal install reads the profile's pin for a bundled pack wherever it
  // runs. A sourced pack reads the manifest that registers its source: the
  // profile from the home, or the project that a personal selection came from.
  const personal =
    home !== undefined && (isHome(home, root) || !name.includes('/'))
      ? home
      : undefined

  const { manifest, label } = personal
    ? personalManifest(personal)
    : readProjectManifest(root, options.projectRoot)

  const pinned =
    manifest && Object.hasOwn(manifest.packs, name)
      ? manifest.packs[name]
      : undefined

  if (!name.includes('/')) {
    const pack = resolvePack(
      name,
      version ??
        (!catalog?.latest && typeof pinned === 'string' ? pinned : undefined),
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
    throw new Error(`Configure the source for "${name}" in ${label}.`)
  }

  // Skills read the skills route of a split source.
  const sources = skillSources(manifest.sources)!
  const source = catalog?.source ?? sources[alias]!

  if (typeof source !== 'string' && options.offline)
    throw new OfflineSkillError()

  const pinnedVersion = typeof pinned === 'string' ? pinned : pinned?.version
  // Both manifest schemas resolve personal skill catalogs from the real home.
  const sourceRoot = personal?.resolved ?? root

  const localCatalog = (route: string) => ({
    folder: resolve(sourceRoot, route),
    route,
    name,
    alias,
  })

  let selected = version ?? (catalog?.latest ? undefined : pinnedVersion)

  if (typeof source === 'string') {
    checkLocalCatalog(localCatalog(source))
  }

  if (selected === undefined) {
    const { pack } = await selectPack(
      sourceRoot,
      { [alias]: source },
      name,
      undefined,
      {
        onProgress: options.onProgress,
      },
    )

    selected = pack.version
  }

  const descriptorPath = `${packName}/${selected}.json`

  const raw =
    typeof source === 'string'
      ? readLocalSkillDescriptor({
          ...localCatalog(source),
          descriptor: descriptorPath,
        })
      : await readGithubText(
          source,
          source.ref,
          descriptorPath,
          undefined,
          (repository) =>
            options.onProgress?.([`Resolving ${name} from ${repository}`]),
        )

  const descriptor = packDescriptor(raw, descriptorPath, packName, selected)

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
        () =>
          options.onProgress?.([
            `Downloading the ${basename(skill.path)} skill`,
          ]),
      ),
      source: `github:${source.repo}:${source.path ?? ''}:${packName}/${skill.path}`,
      revision: `${selected}@${source.ref}`,
    }
  }

  return loadLocalCatalogSkill({
    catalog: localCatalog(source),
    descriptor: descriptorPath,
    skillPath: skill.path,
    version: selected,
    home,
  })
}
