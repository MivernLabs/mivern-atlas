import { join, basename } from 'node:path'
import { skillLineEndingMismatch } from '../checkout-line-endings.ts'
import { portablePath, type PathValue, stat } from '../../files/index.ts'
import { errorMessage } from '../../errors/index.ts'
import {
  type InstallPath,
  type Skill,
  skillStateLabel,
} from '../state/index.ts'
import {
  marker,
  matchingCopy,
  UnsupportedSkillResource,
  HardLinkedResource,
} from '../resources.ts'
import {
  type CopyPin,
  editedMarker,
  type InstalledPin,
  readMarker,
  SkillLocalEdits,
  missingBundleMessage,
  markerSourceMatches,
  pinnedFiles,
} from '../ownership.ts'
import {
  editedMarkerMessage,
  foreignMarkerStop,
  SkillMarkerStop,
} from '../marker-messages.ts'
import { sameCatalogVersion } from '../catalog-revision.ts'
import { type SkillRoute } from '../routes.ts'
import { type SourceFolders } from '../source-holders.ts'
import { type InstallItem } from './plan.ts'

// What an install does at a skill destination: install where nothing is,
// adopt an identical folder without a marker, and keep or update a copy whose
// marker names this skill. It refuses an unmanaged folder, another source and
// local edits.
export function planTarget(options: {
  route: SkillRoute
  skill: Skill
  sha256: string
  home?: PathValue
  root: PathValue
  installs: readonly InstallPath[] | undefined
  sources: SourceFolders
  loadedSources?: SourceFolders | undefined
  locked: string | undefined
  previous?: CopyPin
  recorded?: { pin: CopyPin; identity: string }
  flags?: string
  rerunAdd?: boolean
  dryRun?: boolean
  files?: readonly { path: string }[]
  diagnoseMissingBundle?: boolean
  restored?: string
  // The pin an interrupted in-place update leaves in the copy once recovery
  // finishes it. Recovery verified every file, so the plan uses the pin.
  settled?: { source: string; revision?: string; sha256: string }
  legacySource?: string
  catalogRoot?: string
  // The sources an earlier version of the same pack skill had, by revision,
  // when its folder moved between versions.
  moved?: ReadonlyMap<string, string>
}): InstallItem['action'] {
  const { route, sha256, home, restored } = options
  const target = route.destination

  const user = home !== undefined

  const pinned = (checksum: string | undefined) => {
    const files = options.files ?? options.skill.files

    if (checksum === sha256 && files.length > 0)
      return new Set(files.map(({ path }) => path))

    if (checksum === options.previous?.sha256)
      return pinnedFiles(options.root, options.previous)
  }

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

  if (!ownership) {
    if (entry.isDirectory()) {
      try {
        if (
          matchingCopy(existing, sha256, 'adopt', user, () =>
            pinned(sha256),
          ) !== undefined
        )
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

  if (user && ownership.isFile() && ownership.nlink > 1)
    throw new Error(
      `Skill ownership file at "${portablePath(target)}" has multiple hard links. Replace it with a standalone file.`,
    )

  const installed = ownership.isFile()
    ? readMarker(join(existing, marker))
    : null

  const onMissingBundle = options.diagnoseMissingBundle
    ? () => {
        throw new Error(missingBundleMessage)
      }
    : undefined

  if (installed === null) {
    const { recorded, skill, flags, rerunAdd, dryRun } = options
    const nonFile = !ownership.isFile()

    const samePin =
      recorded?.pin.sha256 === sha256 &&
      recorded.pin.revision === skill.revision

    // Only the recorded folder with unchanged skill files can stay current.
    const verified =
      recorded !== undefined &&
      (samePin || nonFile) &&
      editedMarker(existing, recorded.pin, recorded.identity, home, {
        ...options,
        onMissingBundle,
      })

    if (samePin && verified) return 'current'

    const message = editedMarkerMessage({
      target,
      flags,
      existing,
      step: verified ? 'update' : 'blocked',
      dryRun,
      rerunAdd,
    })

    if (nonFile) throw new SkillMarkerStop(message)

    throw new Error(message)
  }

  checkInstalledSource(installed, options)

  const contents = matchingCopy(
    existing,
    installed.sha256,
    'installed',
    user,
    () => pinned(installed.sha256),
    onMissingBundle,
    restored === undefined
      ? (files) => {
          const lineEndings = skillLineEndingMismatch({
            name: basename(target),
            root: options.root,
            scope: user ? 'user' : 'project',
            folder: target,
            files,
            pinned: installed.sha256,
            copy: {
              requested: route.requested,
              installs: options.installs,
              sources: options.sources,
              loadedSources: options.loadedSources,
              locked: options.locked,
              flags: options.flags,
            },
          })

          if (lineEndings !== undefined) throw lineEndings
        }
      : undefined,
  )

  if (contents === undefined)
    throw new SkillLocalEdits(
      skillStateLabel(options.root, user ? 'user' : 'project', target),
    )

  return versionAction(installed, options)
}

// The copy's marker must name the skill's source, the source an older Atlas
// recorded for it, or the source of the same pack skill at the version the
// marker names, as a move between versions leaves it.
function checkInstalledSource(
  installed: InstalledPin,
  options: Parameters<typeof planTarget>[0],
): void {
  const { route, skill, home, flags, rerunAdd } = options

  if (!markerSourceMatches(installed, skill.source, home, options))
    throw foreignMarkerStop(route.destination, flags, rerunAdd)
}

function versionAction(
  installed: InstalledPin,
  { route, skill, sha256 }: Parameters<typeof planTarget>[0],
): InstallItem['action'] {
  const unchanged = installed.sha256 === sha256

  if (
    !unchanged &&
    skill.revision !== undefined &&
    installed.revision === skill.revision
  ) {
    throw new Error(
      `Skill "${basename(route.destination)}" changed under the installed revision. Restore its contents or publish a new version.`,
    )
  }

  return unchanged &&
    (skill.revision === installed.revision ||
      sameCatalogVersion(installed, skill))
    ? 'current'
    : 'update'
}
