import {
  scopedCommand,
  scopedCommandWith,
  type OnProgress,
} from '../../output/index.ts'
import { type GithubSource } from '../../github/index.ts'
import { packRequest } from '../../manifest/index.ts'
import { isLocalRequest, sameSkillSource, locateSource } from '../sources.ts'
import { type PathValue } from '../../files/index.ts'
import { OfflineSkillError, loadSkill } from '../load.ts'
import {
  type SkillState,
  type SkillScope,
  type SkillPin,
  type SkillSelection,
  type Skill,
} from '../state/index.ts'
import { selectionRoot } from '../routes.ts'
import { digest } from '../resources.ts'
import { skillName } from '../metadata.ts'

// Loads the skill a lock entry pins, from the verified cache or its source,
// and checks that it is the locked skill.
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

  // A catalog can move to a different commit carrying the same skill version.
  // Verify the bundle below before using it to restore the original skill pin.
  const skill = sameGithubPackVersion(selection, pin, spelled)
    ? { ...spelled, revision: pin.revision }
    : spelled

  const sha256 = digest(skill.files)

  if (
    skillName(skill.files) !== name ||
    skill.source !== pin.source ||
    skill.revision !== pin.revision ||
    sha256 !== pin.sha256
  ) {
    const add = scopedCommandWith('atlas skill add', flags, [
      "the skill's source",
      'hosts',
    ])

    throw new Error(
      `Skill "${name}" differs from its lock. Restore the pinned source or rerun ${add} to select a new version.`,
    )
  }

  const { pin: fetched, text } = ledger.encode(skill, sha256, selection)

  if (fetched.cache !== pin.cache)
    throw new Error(`Skill "${name}" resources differ from the locked bundle.`)

  return { skill, sha256, text, sourceRoot }
}

function sameGithubPackVersion(
  selection: SkillSelection,
  pin: SkillPin,
  skill: Skill,
): boolean {
  if (
    !pin.source.startsWith('github:') ||
    skill.source !== pin.source ||
    skill.revision === pin.revision ||
    isLocalRequest(selection.request) ||
    selection.request.startsWith('https://')
  )
    return false

  const { version } = packRequest(selection.request)

  if (version === undefined) return false

  const prefix = `${version}@`

  return (
    pin.revision?.startsWith(prefix) === true &&
    skill.revision?.startsWith(prefix) === true
  )
}
