import { join } from 'node:path'
import { type AtlasError } from '../errors/index.ts'
import { mark, toned, type OutputLine } from '../output/index.ts'
import {
  type ReadSkillPaths,
  prepareSkillSync,
  routePlanCause,
  SkillSyncFailure,
} from '../skills/index.ts'
import {
  checkStateReadAccess,
  combineFileChanges,
  lockCleanupChanges,
  DestinationPlan,
  stat,
  planStateIgnore,
  type FileChange,
} from '../files/index.ts'
import { rootRules, scopeRules } from '../guidance/index.ts'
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
import { removeSelection, saveBlockedRemoval } from './remove-selection.ts'
import { unsupported, targetHosts } from './host-targets.ts'
import { hasAbsoluteSources } from './sources.ts'
import { resolveSelections } from './selection.ts'
import {
  fileResultLines,
  type ProjectCounts,
  type ProjectReport,
} from './report.ts'
import { writePlan } from './write-plan.ts'
import { stateIgnoreChange } from './preview-writes.ts'
import {
  type RemovedPack,
  skippedSkillLines,
  unfinishedSkillLines,
} from './skill-failure.ts'

type SyncReport = ProjectReport & {
  readonly notice?: OutputLine | undefined
  readonly changes?: readonly FileChange[] | undefined
}

export function syncProject(
  context: ProjectContext,
  offline = false,
  dryRun = false,
): Promise<SyncReport> {
  return reconcileProject(context, { offline, dryRun })
}

export async function reconcileProject(
  context: ProjectContext,
  options: {
    offline?: boolean
    dryRun?: boolean
    remove?: { name: string; folder?: string }
  },
): Promise<SyncReport> {
  const { offline, dryRun, remove } = options
  validateState(context)

  const noProfile = (): SyncReport => {
    const hosts = targetHosts(context, { schema: 1, packs: {} })

    const notice = toned('info', [
      'No personal guidance profile. Run ',
      ...scopedStep(context, 'atlas init'),
      '.',
    ])

    return {
      counts: { packs: 0, hosts: 0 },
      notice,
      lines: [notice, ...unsupported(context, hosts)],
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
    let notice: OutputLine | undefined
    let guidance: readonly OutputLine[]
    let counts: ProjectCounts
    let previewGuidance: (() => FileChange[]) | undefined
    let applyGuidance: (() => void) | undefined
    let removed: RemovedPack | undefined

    if (context.scope === 'user' && !stat(location.path) && !remove) {
      const report = noProfile()
      counts = report.counts
      guidance = report.lines
      notice = report.notice
      const ignore = planStateIgnore(context.root, true)
      applyGuidance = ignore?.apply

      if (ignore) previewGuidance = () => [stateIgnoreChange(ignore)]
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

      const removal =
        remove && removeSelection({ manifest, lock, location, ...remove })

      removed = removal?.removed

      const changedPins: AtlasError[] = []

      const resolved = await resolveSelections(context, manifest, lock, {
        offline,
        ...(removal && {
          onLocalPackChanged: (error) => changedPins.push(error),
        }),
      })

      if (removal && changedPins.length > 0) {
        return saveBlockedRemoval(context, {
          location,
          manifest,
          lock,
          removal,
          changedPins,
        })
      }

      const status = removal
        ? toned('success', [...removal.status, ' and synced guidance.'])
        : dryRun
          ? toned('info', 'Would sync guidance from pinned packs.')
          : toned('success', [
              mark('verb', 'Synced'),
              ' guidance from pinned packs.',
            ])

      const plan = writePlan(context, location, manifest, resolved, {
        dryRun,
        listFiles: remove === undefined && !dryRun,
        destinations,
        writeManifest: remove !== undefined,
        retiredPack: removal?.retiredPack,
        skillPaths: skillPaths(),
      })

      previewGuidance = plan.preview
      applyGuidance = () => plan.apply(context.beforeGuidanceRename)
      counts = plan.counts

      guidance = [
        plan.changed ? status : toned('info', 'Guidance is up to date.'),
        ...fileResultLines(plan.files),
        ...plan.messages,
      ]
    }

    const planned = validateSkills(() => skills.validate(destinations))

    const guidanceChanges = () => [
      ...lockCleanupChanges(context.directory, [
        join(context.directory, '.write-lock'),
        join(context.directory, '.skill-write-lock'),
      ]),
      ...(previewGuidance?.() ?? []),
    ]

    if (planned.failure) {
      if (!dryRun) applyGuidance?.()

      return {
        counts,
        lines: guidance,
        notice,
        changes: dryRun ? combineFileChanges(guidanceChanges()) : undefined,
        failure: skippedSkillLines(context, planned.failure.failures, removed, {
          unreadablePaths: planned.failure.unreadablePaths.values(),
        }),
      }
    }

    if (dryRun) {
      return {
        counts,
        lines: [...guidance, ...skills.preview(planned.value)],
        notice,
        changes: combineFileChanges([
          ...guidanceChanges(),
          ...skills.changes(planned.value),
        ]),
      }
    }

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
    if (!(error instanceof SkillSyncFailure)) throw routePlanCause(error)

    return { failure: error }
  }
}
