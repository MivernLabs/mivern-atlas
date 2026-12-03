import {
  scopedCommand,
  scopedCommandWith,
  type OnProgress,
} from '../../output/index.ts'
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
import { sameSkillSource, locateSource } from '../sources.ts'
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
  const cached = ledger.cached(pin)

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
      ))
  } catch (error) {
    if (error instanceof OfflineSkillError) throw offlineError()

    throw error
  }

  // A source recorded under another spelling of the same place is the same source. Keep the recorded spelling.
  const skill =
    loaded.source !== pin.source &&
    sameSkillSource(pin.source, loaded.source, (route) =>
      locateSource(root, scope, user, route),
    )
      ? { ...loaded, source: pin.source }
      : loaded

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
