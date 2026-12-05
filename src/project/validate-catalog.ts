import { join, relative } from 'node:path'
import { checkPackIdentity, inspectDescriptor } from '../catalog/index.ts'
import { errorMessage, isProgrammingError } from '../errors/index.ts'
import { portablePath } from '../files/index.ts'
import {
  isSourceAlias,
  localPackFolders,
  packFileVersions,
  readLegacyLocalPack,
  readLocalPackDescriptor,
  readLocalPackFiles,
  readLocalPackResource,
  resolveLocalPackPath,
  statLocalPackPath,
} from '../manifest/index.ts'
import { inspectCatalogSkill } from '../skills/index.ts'

type Diagnostic = { path: string; message: string; fix: string }

type CatalogValidation = {
  catalog: string
  packs: { path: string; name: string; version: string }[]
  skills: { descriptor: string; path: string; name: string | null }[]
  diagnostics: Diagnostic[]
}

export function validateCatalog(catalog: string): CatalogValidation {
  const result: CatalogValidation = {
    catalog: portablePath(catalog),
    packs: [],
    skills: [],
    diagnostics: [],
  }

  const label = (path: string) => portablePath(relative(catalog, path)) || '.'

  const report = (path: string, error: unknown, fix: string) => {
    if (isProgrammingError(error)) throw error

    result.diagnostics.push({
      path: label(path),
      message: errorMessage(error),
      fix,
    })
  }

  let folders

  try {
    if (!statLocalPackPath(catalog, 'directory')?.isDirectory())
      throw new Error('The catalog path must be a directory.')

    folders = localPackFolders(catalog, {
      includeInvalidNames: true,
      onUnreadable: (name, error) =>
        report(
          join(catalog, name),
          error,
          'Restore read and search access to the pack directory.',
        ),
    })
  } catch (error) {
    report(catalog, error, 'Pass an existing, readable catalog directory.')

    return result
  }

  for (const name of folders) {
    const directory = join(catalog, name)
    let files

    try {
      files = readLocalPackFiles(directory).sort()
    } catch (error) {
      report(
        directory,
        error,
        'Restore read and search access to the pack directory.',
      )

      continue
    }

    const descriptors = files.filter((file) => file.endsWith('.json'))

    for (const file of descriptors) {
      const path = join(directory, file)
      const version = file.slice(0, -'.json'.length)
      result.packs.push({ path: label(path), name, version })

      let raw

      try {
        raw = readLocalPackDescriptor(path)
      } catch (error) {
        report(path, error, 'Restore a readable descriptor saved as UTF-8.')
        continue
      }

      const { identity, resources } = inspectDescriptor(
        raw,
        label(path),
        (message) => {
          report(path, message, 'Correct the descriptor at this path.')
        },
      )

      if (identity) {
        try {
          checkPackIdentity(identity, label(path), { name, version })
        } catch (error) {
          report(
            path,
            error,
            'Use the descriptor name as the folder and its version as the filename.',
          )
        }
      }

      const skills = resources.filter(({ kind }) => kind === 'skill')

      for (const resource of resources) {
        const location = join(directory, resource.path)

        if (resource.kind === 'skill') {
          const skillName = inspectCatalogSkill({
            descriptor: path,
            path: resource.path,
            skills,
            report,
          })

          result.skills.push({
            descriptor: label(path),
            path: label(location),
            name: skillName,
          })

          continue
        }

        try {
          const base = resolveLocalPackPath(directory, 'directory')
          readLocalPackResource(base, path, resource.path)
        } catch (error) {
          report(
            location,
            error,
            'Restore a readable UTF-8 Markdown file inside the pack or correct its descriptor path.',
          )
        }
      }
    }

    const legacyVersions = packFileVersions(
      files.filter((file) => file.endsWith('.md')),
    )

    for (const version of legacyVersions) {
      if (descriptors.includes(`${version}.json`)) continue

      const path = join(directory, `${version}.md`)
      result.packs.push({ path: label(path), name, version })

      if (!isSourceAlias(name)) {
        report(
          directory,
          'Invalid pack folder name.',
          'Use a lowercase letter followed by lowercase letters, digits or hyphens.',
        )
      }

      try {
        readLegacyLocalPack(directory, name, version)
      } catch (error) {
        report(
          path,
          error,
          'Restore a readable legacy pack file saved as UTF-8.',
        )
      }
    }
  }

  if (result.packs.length === 0 && result.diagnostics.length === 0) {
    report(
      catalog,
      'The catalog has no versioned pack files.',
      'Add a descriptor at <pack>/<version>.json or pass a catalog directory with packs.',
    )
  }

  return result
}
