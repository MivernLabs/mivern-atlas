import { mark, toned, type OutputLine } from '../output/index.ts'
import { prepareSkillSync } from '../skills/index.ts'
import { DestinationPlan, stat, planStateIgnore } from '../files/index.ts'
import { type LockedPack } from '../lock/index.ts'
import { type ProjectContext } from './context.ts'
import { validateState, hasDirectory, withWriteLock } from './write-lock.ts'
import {
  manifestLocation,
  rawManifest,
  manifestForWrite,
  readManifest,
} from './manifest-file.ts'
import { readLock } from './lockfile.ts'
import { unsupported, targetHosts } from './host-targets.ts'
import { hasAbsoluteSources } from './sources.ts'
import { resolveSelections } from './selection.ts'
import { writePlan } from './write-plan.ts'

export function syncProject(
  context: ProjectContext,
  offline = false,
  dryRun = false,
): Promise<OutputLine[]> {
  return reconcileProject(context, { offline, dryRun })
}

export async function reconcileProject(
  context: ProjectContext,
  options: {
    offline?: boolean
    dryRun?: boolean
    remove?: { name: string; folder?: string }
  },
): Promise<OutputLine[]> {
  const { offline, dryRun, remove } = options
  validateState(context)

  const noProfile = (): OutputLine[] => [
    toned('info', [
      'No personal guidance profile. Run ',
      mark('command', 'atlas init --scope user'),
      '.',
    ]),
    ...unsupported(context, targetHosts(context, { schema: 1, packs: {} })),
  ]

  if (context.scope === 'user' && !hasDirectory(context) && !remove)
    return noProfile()

  const skills = await prepareSkillSync(
    context.cwd,
    context.scope,
    context.homeOverride,
    offline,
  )

  const operation = async () => {
    const destinations = new DestinationPlan(context.root)
    const location = manifestLocation(context)
    let guidance: OutputLine[]
    let applyGuidance: (() => void) | undefined

    if (context.scope === 'user' && !stat(location.path) && !remove) {
      guidance = noProfile()
      applyGuidance = planStateIgnore(context.root, true)
    } else {
      // Sync writes atlas.json only to remove a pack or to store absolute personal paths as routes.
      const writes =
        remove !== undefined ||
        (context.scope === 'user' &&
          hasAbsoluteSources(rawManifest(context, location)))

      const manifest = writes
        ? manifestForWrite(context, location)
        : readManifest(context, location)

      const lock = readLock(context)
      let status: OutputLine
      let retiredPack: LockedPack | undefined

      if (remove) {
        const { name, folder } = remove

        const packs =
          folder === undefined
            ? manifest.packs
            : manifest.scopes?.[folder]?.packs

        const label = folder === undefined ? '' : ` from ${folder}`

        if (!packs || !Object.hasOwn(packs, name))
          throw new Error(`Pack "${name}" is not selected${label}.`)

        delete packs[name]

        const locked =
          folder === undefined ? lock?.packs : lock?.scopes?.[folder]?.packs

        if (locked && Object.hasOwn(locked, name)) retiredPack = locked[name]

        status = toned('success', [
          'Removed ',
          mark('pack', name),
          ...(folder === undefined ? [] : [' from ', mark('path', folder)]),
          ' and synced guidance.',
        ])
      } else {
        status = dryRun
          ? toned('info', 'Would sync guidance from pinned packs.')
          : toned('success', 'Synced guidance from pinned packs.')
      }

      const resolved = await resolveSelections(context, manifest, lock, {
        offline,
      })

      const plan = writePlan(context, location, manifest, resolved, {
        dryRun,
        destinations,
        writeManifest: remove !== undefined,
        retiredPack,
      })

      if (!plan.changed) status = toned('info', 'Guidance is up to date.')

      applyGuidance = () => plan.apply(context.beforeGuidanceRename)
      guidance = [status, ...plan.messages]
    }

    const preparedSkills = skills.validate(destinations)

    if (dryRun) return [...guidance, ...skills.preview(preparedSkills)]

    applyGuidance?.()

    return [...guidance, ...skills.apply(preparedSkills)]
  }

  return dryRun
    ? operation()
    : withWriteLock(context, () => skills.withWrite(operation))
}
