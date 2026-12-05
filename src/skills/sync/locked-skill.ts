import { join } from 'node:path'
import { scopedCommand, type OnProgress } from '../../output/index.ts'
import { type GithubSource } from '../../github/index.ts'
import { sameSkillSource, locateSource } from '../sources.ts'
import { type PathValue } from '../../files/index.ts'
import { OfflineSkillError, SkillResourceMissing, loadSkill } from '../load.ts'
import {
  type SkillState,
  type SkillScope,
  type SkillPin,
  type SkillSelection,
  type Skill,
} from '../state/index.ts'
import { selectionRoot } from '../routes.ts'
import { sameCatalogVersion } from '../catalog-revision.ts'
import { digest } from '../resources.ts'
import { skillLineEndingMismatch } from '../checkout-line-endings.ts'
import { skillName } from '../metadata.ts'

// Loads the skill a lock entry pins, from the verified cache or its source,
// and checks that it is the locked skill.
export class LockedSkillChanged extends Error {}

export async function loadLockedSkill(options: {
  root: string
  scope: PathValue
  scopeType: SkillScope
  flags: string | undefined
  ledger: SkillState
  name: string
  selection: SkillSelection
  pin: SkillPin
  offline: boolean
  onProgress?: OnProgress | undefined
  catalogSource?: GithubSource
}): Promise<{
  skill: Skill
  sha256: string
  text: string
  sourceRoot: string
}> {
  const {
    root,
    scope,
    scopeType,
    flags,
    ledger,
    name,
    selection,
    pin,
    offline,
  } = options

  const user = scopeType === 'user'

  const cached =
    options.catalogSource === undefined ? ledger.cached(pin) : undefined

  const offlineError = () =>
    new OfflineSkillError(
      `No verified cached copy of skill "${name}". Run ${scopedCommand('atlas sync', flags)} online first.`,
    )

  if (!cached && offline && pin.source.startsWith('github:'))
    throw offlineError()

  const sourceRoot = user ? selectionRoot(scope, selection) : root

  let loaded

  try {
    loaded =
      cached ??
      (await loadSkill(
        sourceRoot,
        selection.request,
        {
          scope: scopeType,
          projectRoot: root,
          hosts: selection.hosts,
          offline,
          name: selection.name,
          ref: selection.ref,
          path: selection.path,
          onProgress: options.onProgress,
        },
        user ? scope : undefined,
        options.catalogSource && { source: options.catalogSource },
      ))
  } catch (error) {
    if (error instanceof OfflineSkillError) throw offlineError()

    throw error
  }

  // A source recorded under another spelling of the same place is the same source. Keep the recorded spelling.
  const spelled =
    loaded.source !== pin.source &&
    sameSkillSource(pin.source, loaded.source, (route) =>
      locateSource(root, scope, user, route),
    )
      ? { ...loaded, source: pin.source }
      : loaded

  // Project source updates cannot rewrite personal selections from that project.
  // An interrupted source publish can also leave the old revision in the lock.
  // In both cases the version, source and full bundle must still match the pin.
  const equivalent = sameCatalogVersion(pin, spelled)

  const skill =
    equivalent && options.catalogSource === undefined
      ? { ...spelled, revision: pin.revision }
      : spelled

  if (
    options.catalogSource !== undefined &&
    !skill.files.some(({ path }) => path === 'SKILL.md')
  )
    throw new SkillResourceMissing('The skill directory is missing SKILL.md.')

  const sha256 = digest(skill.files)

  const declared =
    options.catalogSource === undefined || sha256 === pin.sha256
      ? skillName(skill.files)
      : undefined

  if (
    skill.source !== pin.source ||
    (skill.revision !== pin.revision && !equivalent) ||
    sha256 !== pin.sha256 ||
    declared !== name
  ) {
    if (
      skill.source === pin.source &&
      (skill.revision === pin.revision || equivalent) &&
      sha256 !== pin.sha256 &&
      declared === name
    ) {
      const lineEndings = skillLineEndingMismatch({
        scopeRoot: user ? join(scope.resolved, '.atlas') : scope.resolved,
        source: pin.source,
        locate: (route) => locateSource(root, scope, user, route),
        files: skill.files,
        pinned: pin.sha256,
      })

      if (lineEndings !== undefined) throw new LockedSkillChanged(lineEndings)
    }

    const update = scopedCommand(`atlas skill update ${name}`, flags)

    const ref = selection.request.startsWith('https://')
      ? ' with --ref <revision>'
      : ''

    throw new LockedSkillChanged(
      `Skill "${name}" differs from its lock. Restore the pinned source or run ${update}${ref} to select a new version.`,
    )
  }

  const { pin: fetched, text } = ledger.encode(skill, sha256, selection)

  if (fetched.cache !== pin.cache)
    throw new LockedSkillChanged(
      `Skill "${name}" resources differ from the locked bundle.`,
    )

  return { skill, sha256, text, sourceRoot }
}
