import { mark, toned, type OutputLine } from '../output/index.ts'
import { type ReadSkillPaths, prepareSkillSync } from '../skills/index.ts'
import { DestinationPlan, stat, planStateIgnore } from '../files/index.ts'
import { type LockedPack } from '../lock/index.ts'
import { type ProjectContext } from './context.ts'
import {
  validateState,
  hasDirectory,
  missingAtlasError,
  withWriteLock,
  previewSkillPaths,
} from './write-lock.ts'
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
import {
  fileResultLines,
  type ProjectCounts,
  type ProjectReport,
} from './report.ts'
import { writePlan } from './write-plan.ts'

export function syncProject(
  context: ProjectContext,
  offline = false,
  dryRun = false,
): Promise<ProjectReport> {
  return reconcileProject(context, { offline, dryRun })
}

export async function reconcileProject(
  context: ProjectContext,
  options: {
    offline?: boolean
    dryRun?: boolean
    remove?: { name: string; folder?: string }
  },
): Promise<ProjectReport> {
  const { offline, dryRun, remove } = options
  validateState(context)

  const noProfile = (): ProjectReport => {
    const hosts = targetHosts(context, { schema: 1, packs: {} })

    return {
      counts: { packs: 0, hosts: 0 },
      lines: [
        toned('info', [
          'No personal guidance profile. Run ',
          mark('command', 'atlas init --scope user'),
          '.',
        ]),
        ...unsupported(context, hosts),
      ],
    }
  }

  if (!hasDirectory(context)) {
    if (context.scope === 'user' && !remove) return noProfile()

    throw missingAtlasError(context)
  }

  const skills = await prepareSkillSync(
    context.cwd,
    context.scope,
    context.homeOverride,
    offline,
    context.onProgress,
  )

  const operation = async (skillPaths: ReadSkillPaths) => {
    const destinations = new DestinationPlan(context.root)
    const location = manifestLocation(context)
    let guidance: readonly OutputLine[]
    let counts: ProjectCounts
    let applyGuidance: (() => void) | undefined

    if (context.scope === 'user' && !stat(location.path) && !remove) {
      const report = noProfile()
      counts = report.counts
      guidance = report.lines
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

        const group =
          folder === undefined ? manifest : manifest.scopes?.[folder]

        const label = folder === undefined ? '' : ` from ${folder}`

        if (!group || !Object.hasOwn(group.packs, name))
          throw new Error(`Pack "${name}" is not selected${label}.`)

        delete group.packs[name]

        // The same write drops the pack's disabled sections.
        if (group.disabled && Object.hasOwn(group.disabled, name)) {
          delete group.disabled[name]

          if (Object.keys(group.disabled).length === 0) delete group.disabled
        }

        const locked =
          folder === undefined ? lock?.packs : lock?.scopes?.[folder]?.packs

        if (locked && Object.hasOwn(locked, name)) retiredPack = locked[name]

        status = toned('success', [
          mark('verb', 'Removed'),
          ' ',
          mark('pack', name),
          ...(folder === undefined ? [] : [' from ', mark('path', folder)]),
          ' and synced guidance.',
        ])
      } else {
        status = dryRun
          ? toned('info', 'Would sync guidance from pinned packs.')
          : toned('success', [
              mark('verb', 'Synced'),
              ' guidance from pinned packs.',
            ])
      }

      const resolved = await resolveSelections(context, manifest, lock, {
        offline,
      })

      const plan = writePlan(context, location, manifest, resolved, {
        dryRun,
        listFiles: remove === undefined && !dryRun,
        destinations,
        writeManifest: remove !== undefined,
        retiredPack,
        skillPaths: skillPaths(),
      })

      if (!plan.changed) status = toned('info', 'Guidance is up to date.')

      applyGuidance = () => plan.apply(context.beforeGuidanceRename)
      counts = plan.counts
      guidance = [status, ...fileResultLines(plan.files), ...plan.messages]
    }

    const preparedSkills = skills.validate(destinations)

    if (dryRun)
      return { counts, lines: [...guidance, ...skills.preview(preparedSkills)] }

    applyGuidance?.()

    return { counts, lines: [...guidance, ...skills.apply(preparedSkills)] }
  }

  return dryRun
    ? operation(() => previewSkillPaths(context))
    : withWriteLock(context, () => skills.withWrite(operation))
}
