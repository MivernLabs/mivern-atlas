import { mark, toned, type OutputLine } from '../output/index.ts'
import {
  type ReadSkillPaths,
  prepareSkillSync,
  SkillSyncFailure,
} from '../skills/index.ts'
import {
  checkStateReadAccess,
  DestinationPlan,
  stat,
  planStateIgnore,
} from '../files/index.ts'
import { rootRules, scopeRules } from '../guidance/index.ts'
import { type LockedPack } from '../lock/index.ts'
import { type ProjectContext, scopeFlags, scopedStep } from './context.ts'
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
import {
  type RemovedPack,
  skippedSkillLines,
  unfinishedSkillLines,
} from './skill-failure.ts'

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
          ...scopedStep(context, 'atlas init'),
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

  const projectLocation =
    context.scope === 'project' ? manifestLocation(context) : undefined

  if (projectLocation) {
    checkStateReadAccess(projectLocation.path)
    checkStateReadAccess(context.lockfile)
  }

  if (!dryRun && (projectLocation || stat(context.manifest))) {
    const folders = projectLocation
      ? Object.keys(readManifest(context, projectLocation).scopes ?? {})
      : []

    // Fail before taking the write locks. Guidance planning reads the rules
    // again while it holds the locks so it uses the current contents.
    rootRules(context.root, context.scope)

    for (const folder of folders) scopeRules(context.root, folder, folders)
  }

  const skills = await prepareSkillSync(
    context.cwd,
    { scope: context.scope, flags: scopeFlags(context), dryRun },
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
    let removed: RemovedPack | undefined

    if (context.scope === 'user' && !stat(location.path) && !remove) {
      const report = noProfile()
      counts = report.counts
      guidance = report.lines
      applyGuidance = planStateIgnore(context.root, true)?.apply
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

        removed = { name, folder, manifest: location.label }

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

    const planned = validateSkills(() => skills.validate(destinations))

    if (planned.failure) {
      if (!dryRun) applyGuidance?.()

      return {
        counts,
        lines: guidance,
        failure: skippedSkillLines(context, planned.failure.failures, removed, {
          unreadablePaths: planned.failure.unreadablePaths.values(),
        }),
      }
    }

    if (dryRun)
      return { counts, lines: [...guidance, ...skills.preview(planned.value)] }

    applyGuidance?.()

    // Guidance is written. A skill step that fails leaves its journal, and
    // the next sync finishes it.
    try {
      const hooks = { afterRemove: context.afterSkillRemove }

      return {
        counts,
        lines: [...guidance, ...skills.apply(planned.value, hooks)],
      }
    } catch (error) {
      return {
        counts,
        lines: guidance,
        failure: unfinishedSkillLines(context, error, removed),
      }
    }
  }

  return dryRun
    ? operation(() => previewSkillPaths(context))
    : withWriteLock(context, (warned) => skills.withWrite(warned, operation))
}

// A skill that failed to load or plan leaves guidance to write. Any other
// failure stops the whole command.
function validateSkills<T>(
  validate: () => T,
): { value: T; failure?: undefined } | { failure: SkillSyncFailure } {
  try {
    return { value: validate() }
  } catch (error) {
    if (!(error instanceof SkillSyncFailure)) throw error

    return { failure: error }
  }
}
