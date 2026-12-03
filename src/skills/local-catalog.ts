import { accessSync, constants } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { AtlasError } from '../errors/index.ts'
import {
  anchorRoute,
  isAccessDenied,
  portablePath,
  readLookupMessage,
  type PathValue,
} from '../files/index.ts'
import {
  missingLocalPackError,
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

    if (code === 'EISDIR') throw packDescriptorNotFile(path)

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
  const pack = resolveLocalPackPath(dirname(path), 'directory')
  const directory = join(pack, skillPath)

  const local = resolveLocalSkillFolder(directory, path)

  const route = relative(pack, local)

  if (route === '..' || route.startsWith(`..${sep}`) || isAbsolute(route)) {
    throw new Error('Skill directory must be inside its pack directory.')
  }

  const source =
    home === undefined ? catalog.route : anchorRoute(home, catalog.folder)

  return {
    files: collectLocal(directory),
    source: `catalog:${source}:${basename(dirname(descriptor))}/${skillPath}`,
    revision: version,
  }
}

function resolveLocalSkillFolder(folder: string, descriptor: string): string {
  try {
    return resolveLocalPackPath(folder, 'directory')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code

    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error

    throw new Error(
      `Cannot find the skill folder "${portablePath(folder)}" listed in pack descriptor "${portablePath(descriptor)}".`,
      { cause: error },
    )
  }
}
