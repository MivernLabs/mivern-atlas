import { prepareSkillSync } from '../skills/index.ts'
import { PartialFailure } from '../errors/index.ts'
import {
  DestinationPlan,
  UnsafeDestination,
  stat,
  planStateIgnore,
} from '../files/index.ts'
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
): Promise<string> {
  return reconcileProject(context, { offline, dryRun })
}

export async function reconcileProject(
  context: ProjectContext,
  options: {
    offline?: boolean
    dryRun?: boolean
    remove?: { name: string; folder?: string }
  },
): Promise<string> {
  const { offline, dryRun, remove } = options
  validateState(context)

  const noProfile = () =>
    [
      'No personal guidance profile. Run atlas init --scope user.',
      ...unsupported(context, targetHosts(context, { schema: 1, packs: {} })),
    ].join('\n')

  if (context.scope === 'user' && !hasDirectory(context) && !remove)
    return noProfile()

  const skills = await prepareSkillSync(
    context.cwd,
    context.scope,
    context.homeOverride,
    offline,
  )

  // A skill that cannot sync must not hold back guidance, which no skill
  // reads. Sync then writes no skill. It reserves every recorded skill copy,
  // so a guidance file that leads into one still stops the sync. A conflict
  // between planned destinations stops the whole sync, as before.
  let skillFailure: { error: unknown } | undefined

  const removeNext =
    'Atlas removed the pack and wrote the guidance. Fix the skill. Then run atlas sync to finish.'

  const skillStep = <T>(step: () => T): T | undefined => {
    try {
      return step()
    } catch (error) {
      if (error instanceof UnsafeDestination) throw error

      skillFailure = { error }

      return undefined
    }
  }

  const finish = (lines: (string | undefined)[]) => {
    const output = lines.filter(Boolean).join('\n')

    // A pack removal already saved atlas.json, so a rerun finds no pack to
    // remove, and sync finishes the skills.
    if (skillFailure)
      throw new PartialFailure(
        output,
        skillFailure.error,
        remove === undefined ? undefined : removeNext,
      )

    return output
  }

  const operation = async () => {
    const destinations = new DestinationPlan(context.root)
    const location = manifestLocation(context)
    let guidance: string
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
      let status: string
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

        status = `Removed ${name}${label} and synced guidance.`
      } else {
        status = dryRun
          ? 'Would sync guidance from pinned packs.'
          : 'Synced guidance from pinned packs.'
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

      if (!plan.changed) status = 'Guidance is up to date.'

      applyGuidance = () => plan.apply(context.beforeGuidanceRename)
      guidance = [status, ...plan.messages].join('\n')
    }

    const checkpoint = destinations.checkpoint()
    const preparedSkills = skillStep(() => skills.validate(destinations))

    if (!preparedSkills) skills.reserve(destinations, checkpoint)

    if (dryRun)
      return finish([
        guidance,
        preparedSkills && skills.preview(preparedSkills),
      ])

    applyGuidance?.()

    return finish([
      guidance,
      preparedSkills && skillStep(() => skills.apply(preparedSkills)),
    ])
  }

  return dryRun
    ? operation()
    : withWriteLock(context, () => skills.withWrite(operation))
}
