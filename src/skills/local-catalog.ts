import { accessSync, constants } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { AtlasError } from '../errors/index.ts'
import {
  anchorRoute,
  isAccessDenied,
  isUnresolvable,
  portablePath,
  readLookupMessage,
  type PathValue,
} from '../files/index.ts'
import {
  missingLocalPackError,
  missingListedResource,
  packDescriptorNotFile,
  readLocalPackText,
  resolveLocalPackPath,
  statLocalPackPath,
} from '../manifest/index.ts'
import { collectLocal } from './resources.ts'
import { type Skill } from './state/index.ts'

type LocalCatalog = {
  folder: string
  name: string
  alias: string
  route: string
}

export class MissingSkillCatalog extends AtlasError {
  readonly folder: string

  constructor({ folder, name, alias }: LocalCatalog) {
    super(
      'missing-skill-catalog',
      `The configured source folder "${portablePath(folder)}" for "${name}" is missing.`,
      {
        next: [
          `Check sources.${alias} in atlas.json. Restore the folder or update the source path.`,
        ],
      },
    )

    this.folder = folder
  }
}

export function checkLocalCatalog(catalog: LocalCatalog): void {
  const { folder, name, alias } = catalog
  const entry = statLocalPackPath(folder, 'directory')

  if (entry === undefined) throw new MissingSkillCatalog(catalog)

  if (!entry.isDirectory()) {
    throw new Error(
      `The configured source folder "${portablePath(folder)}" for "${name}" must be a directory. Check sources.${alias} in atlas.json.`,
    )
  }

  try {
    accessSync(folder, constants.X_OK)
  } catch (error) {
    if (!isAccessDenied(error)) throw error

    throw new Error(readLookupMessage(folder, 'directory'), { cause: error })
  }
}

export function readLocalSkillDescriptor(
  catalog: LocalCatalog & { descriptor: string },
): string {
  const { folder, descriptor, name, alias, route } = catalog
  const path = join(folder, descriptor)
  const pack = dirname(path)

  if (!statLocalPackPath(pack, 'directory')?.isDirectory()) {
    checkLocalCatalog(catalog)

    throw missingLocalPackError(
      { name, alias, packName: basename(pack), known: [] },
      route,
      pack,
    )
  }

  try {
    const entry = statLocalPackPath(path, 'file')

    if (entry !== undefined && !entry.isFile()) {
      throw packDescriptorNotFile(path)
    }

    return readLocalPackText(path)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code

    if (code === 'EISDIR' || code === 'ELOOP') throw packDescriptorNotFile(path)

    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error

    checkLocalCatalog(catalog)

    throw new Error(
      `Cannot find the descriptor "${portablePath(path)}" for "${name}". Check the source path and pack version.`,
      { cause: error },
    )
  }
}

export function loadLocalCatalogSkill(options: {
  catalog: LocalCatalog
  descriptor: string
  skillPath: string
  version: string
  home: PathValue | undefined
}): Skill {
  const { catalog, descriptor, skillPath, version, home } = options
  const path = join(catalog.folder, descriptor)
  const directory = localCatalogSkillDirectory(path, skillPath)

  const source =
    home === undefined ? catalog.route : anchorRoute(home, catalog.folder)

  return {
    // Name SKILL.md under the catalog path as written, like the other errors.
    files: collectLocal(directory).map((file) =>
      file.path === 'SKILL.md'
        ? { ...file, label: join(dirname(path), skillPath, 'SKILL.md') }
        : file,
    ),
    source: `catalog:${source}:${basename(dirname(descriptor))}/${skillPath}`,
    revision: version,
  }
}

export function localCatalogSkillDirectory(
  path: string,
  skillPath: string,
): string {
  const pack = resolveLocalPackPath(dirname(path), 'directory')
  const directory = join(pack, skillPath)

  const local = resolveLocalSkillFolder({
    directory,
    descriptor: path,
    skillPath,
  })

  const route = relative(pack, local)

  if (route === '..' || route.startsWith(`..${sep}`) || isAbsolute(route)) {
    throw new Error('Skill directory must be inside its pack directory.')
  }

  return directory
}

function resolveLocalSkillFolder(options: {
  directory: string
  descriptor: string
  skillPath: string
}): string {
  const { directory, descriptor, skillPath } = options

  try {
    return resolveLocalPackPath(directory, 'directory')
  } catch (error) {
    if (!isUnresolvable(error)) throw error

    throw missingListedResource(skillPath, descriptor, 'directory', error)
  }
}
