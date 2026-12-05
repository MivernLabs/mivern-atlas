import { join, relative } from 'node:path'
import {
  checkPackIdentity,
  inspectDescriptor,
  materializeDescriptor,
} from '../catalog/index.ts'
import { errorMessage, isProgrammingError } from '../errors/index.ts'
import { portablePath } from '../files/index.ts'
import { assertNoSectionMarkers } from '../guidance/index.ts'
import { checkedPackCacheText } from '../lock/index.ts'
import {
  catalogPackFolders,
  packFileVersions,
  readLegacyLocalPack,
  readLocalPackDescriptor,
  readLocalPackFiles,
  readLocalPackResource,
  resolveLocalPackPath,
  statLocalPackPath,
} from '../manifest/index.ts'
import { inspectCatalogSkill, skillFolderConflicts } from '../skills/index.ts'

type Diagnostic = { path: string; message: string; fix: string }

type CatalogValidation = {
  catalog: string
  packs: { path: string; name: string; version: string }[]
  skills: { descriptor: string; path: string; name: string | null }[]
  diagnostics: Diagnostic[]
  warnings: Diagnostic[]
}

export function validateCatalog(catalog: string): CatalogValidation {
  const result: CatalogValidation = {
    catalog: portablePath(catalog),
    packs: [],
    skills: [],
    diagnostics: [],
    warnings: [],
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
    if (!statLocalPackPath(catalog, 'directory')?.isDirectory()) {
      throw new Error('The catalog path must be a directory.')
    }

    folders = catalogPackFolders(catalog, (name, error) => {
      report(
        join(catalog, name),
        error,
        'Restore read and search access to the pack directory.',
      )
    })
  } catch (error) {
    report(catalog, error, 'Pass an existing, readable catalog directory.')

    return result
  }

  for (const { name, validName } of folders) {
    const directory = join(catalog, name)
    let files

    try {
      files = readLocalPackFiles(directory).sort()
    } catch (error) {
      if (!validName && !isProgrammingError(error)) continue

      report(
        directory,
        error,
        'Restore read and search access to the pack directory.',
      )

      continue
    }

    const versions = packFileVersions(files).sort()

    if (!validName) {
      if (versions.length) {
        result.warnings.push({
          path: label(directory),
          message: 'Invalid pack folder name.',
          fix: 'Use a lowercase letter followed by lowercase letters, digits or hyphens.',
        })
      }

      continue
    }

    for (const version of versions) {
      const hasDescriptor = files.includes(`${version}.json`)

      const path = join(
        directory,
        `${version}.${hasDescriptor ? 'json' : 'md'}`,
      )

      result.packs.push({ path: label(path), name, version })

      if (!hasDescriptor) {
        let markdown

        try {
          markdown = readLegacyLocalPack(directory, name, version)
        } catch (error) {
          report(
            path,
            error,
            'Restore a readable legacy pack file saved as UTF-8.',
          )

          continue
        }

        checkMarkers(path, markdown.trimStart(), report)
        checkCacheSize(path, markdown, report)
        continue
      }

      let raw

      try {
        raw = readLocalPackDescriptor(path)
      } catch (error) {
        report(path, error, 'Restore a readable descriptor saved as UTF-8.')
        continue
      }

      const { descriptor, identity, resources, problems } = inspectDescriptor(
        raw,
        label(path),
      )

      for (const message of problems) {
        report(path, message, 'Correct the descriptor at this path.')
      }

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

      for (const error of skillFolderConflicts(skills)) {
        report(
          path,
          error,
          'Rename the skill folders and update their paths in the descriptor.',
        )
      }

      const instructions = new Map<string, string>()
      let firstContent = true
      let unreadableInstructions = false

      for (const resource of resources) {
        const location = join(directory, resource.path)

        if (resource.kind === 'skill') {
          const skillName = inspectCatalogSkill({
            descriptor: path,
            path: resource.path,
            report,
          })

          result.skills.push({
            descriptor: label(path),
            path: label(location),
            name: skillName,
          })

          continue
        }

        let markdown

        try {
          const base = resolveLocalPackPath(directory, 'directory')
          markdown = readLocalPackResource(base, path, resource.path)
        } catch (error) {
          unreadableInstructions = true

          report(
            location,
            error,
            'Restore a readable UTF-8 Markdown file inside the pack or correct its descriptor path.',
          )

          continue
        }

        instructions.set(resource.path, markdown)

        checkMarkers(
          location,
          firstContent ? markdown.trimStart() : markdown,
          report,
        )

        if (markdown.trimStart()) firstContent = false
      }

      if (descriptor && !unreadableInstructions) {
        const pack = materializeDescriptor(
          descriptor,
          (file) => instructions.get(file) ?? '',
        )

        checkCacheSize(path, pack.markdown, report)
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

type Report = (path: string, error: unknown, fix: string) => void

function checkMarkers(path: string, markdown: string, report: Report): void {
  try {
    assertNoSectionMarkers(markdown)
  } catch (error) {
    report(
      path,
      error,
      'Remove the reserved Atlas markers from this Markdown file.',
    )
  }
}

function checkCacheSize(path: string, markdown: string, report: Report): void {
  try {
    checkedPackCacheText(markdown)
  } catch (error) {
    report(
      path,
      error,
      'Reduce the combined instructions to fit within the pack cache limit.',
    )
  }
}
