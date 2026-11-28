import { join, basename } from 'node:path'
import { readFileSync } from 'node:fs'
import { portablePath, type PathValue, stat } from '../../files/index.ts'
import { errorMessage } from '../../errors/index.ts'
import { type Skill, personalSkillSource } from '../state/index.ts'
import {
  marker,
  digest,
  collectLocal,
  UnsupportedSkillResource,
  HardLinkedResource,
} from '../resources.ts'
import { localEditsMessage } from '../ownership.ts'
import { type InstallItem } from './plan.ts'

// What an install does at a skill destination: install where nothing is,
// adopt an identical folder without a marker, and keep or update a copy whose
// marker names this skill. It refuses an unmanaged folder, another source and
// local edits.
export function planTarget(options: {
  target: string
  skill: Skill
  sha256: string
  home?: PathValue
  restored?: string
  // The pin an interrupted in-place update leaves in the copy once recovery
  // finishes it. Recovery verified every file, so the plan uses the pin.
  settled?: { source: string; revision?: string; sha256: string }
  legacySource?: string
  catalogRoot?: string
}): InstallItem['action'] {
  const { target, sha256, home, restored } = options

  const user = home !== undefined
  const existing = restored ?? target
  const entry = stat(existing)

  if (!entry) return 'install'

  if (options.settled) {
    checkInstalledSource(options.settled, options)

    return versionAction(options.settled, options)
  }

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
            `Cannot check unmanaged skill "${portablePath(target)}": ${errorMessage(error)}`,
            { cause: error },
          )
        }

        if (user && error instanceof HardLinkedResource) throw error
      }
    }

    throw new Error(
      `An unmanaged skill exists at "${portablePath(target)}". Move it aside before installing with Atlas.`,
    )
  }

  if (user && ownership.nlink > 1)
    throw new Error(
      `Skill ownership file at "${portablePath(target)}" has multiple hard links. Replace it with a standalone file.`,
    )

  const installed = JSON.parse(readFileSync(join(existing, marker), 'utf8'))

  checkInstalledSource(installed, options)

  if (installed.sha256 !== digest(collectLocal(existing, 'installed', user)))
    throw new Error(localEditsMessage(target))

  return versionAction(installed, options)
}

type InstalledPin = { source?: string; revision?: string; sha256?: string }

// The copy's marker must name the skill's source, or the source an older
// Atlas recorded for it.
function checkInstalledSource(
  installed: InstalledPin | null,
  options: Parameters<typeof planTarget>[0],
): asserts installed is InstalledPin {
  const { target, skill, home, legacySource, catalogRoot } = options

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
    throw new Error(
      `"${portablePath(target)}" belongs to a different skill source.`,
    )
}

function versionAction(
  installed: InstalledPin,
  { target, skill, sha256 }: Parameters<typeof planTarget>[0],
): InstallItem['action'] {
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
