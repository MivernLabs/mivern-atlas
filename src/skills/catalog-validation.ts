import { dirname, join, relative } from 'node:path'
import { isProgrammingError } from '../errors/index.ts'
import { localCatalogSkillDirectory } from './local-catalog.ts'
import { skillName } from './metadata.ts'
import {
  inspectSkillResourcePaths,
  inspectLocalResources,
} from './resources.ts'
import { SkillResourceLimit } from './local-resources.ts'

const limitFix = 'Reduce the skill to at most 512 files and 16 MiB.'

export function inspectCatalogSkill({
  descriptor,
  path,
  report,
}: {
  descriptor: string
  path: string
  report: (path: string, error: unknown, fix: string) => void
}): string | null {
  const folder = join(dirname(descriptor), path)
  const metadata = join(folder, 'SKILL.md')

  let files
  let metadataUnreadable = false
  let limitReported = false

  try {
    const directory = localCatalogSkillDirectory(descriptor, path)

    files = inspectLocalResources(directory, (file, error) => {
      if (error instanceof SkillResourceLimit) {
        limitReported = true

        report(folder, error, limitFix)

        return
      }

      const route = join(folder, relative(directory, file))

      if (route === metadata) metadataUnreadable = true

      report(
        route,
        error,
        'Use readable, portable files and folders within the skill limits.',
      )
    })
  } catch (error) {
    if (isProgrammingError(error)) throw error

    report(
      folder,
      error,
      'Point the descriptor at a readable skill folder inside the pack.',
    )

    return null
  }

  let name = null

  const canCheckMetadata =
    !metadataUnreadable &&
    (!limitReported || files.some(({ path }) => path === 'SKILL.md'))

  if (canCheckMetadata) {
    try {
      name = skillName(files)
    } catch (error) {
      if (isProgrammingError(error)) throw error

      report(
        metadata,
        error,
        'Add or correct SKILL.md with a valid name and description in its YAML front matter.',
      )
    }
  }

  try {
    inspectSkillResourcePaths(files, (file, error) => {
      report(
        join(folder, file),
        error,
        'Use distinct resource paths even when case is ignored.',
      )
    })
  } catch (error) {
    if (!(error instanceof SkillResourceLimit)) throw error
    if (limitReported) return name

    report(folder, error, limitFix)
  }

  return name
}
