import { stat } from '../files/index.ts'
import { mark, toned, type OutputLine } from '../output/index.ts'
import { scopedStep, type ProjectContext } from './context.ts'
import { readLock } from './lockfile.ts'
import { manifestLocation, readManifest } from './manifest-file.ts'
import { checkGuidanceEdits } from './plan-guidance-writes.ts'
import { fileResultLines } from './report.ts'
import { resolveSelections } from './selection.ts'
import { withUpgradeLock } from './write-lock.ts'
import { writePlan } from './write-plan.ts'

export function syncRuleGuidance(
  context: ProjectContext,
): Promise<OutputLine[]> {
  return withUpgradeLock(context, async (skillPaths) => {
    const location = manifestLocation(context)

    if (context.scope === 'user' && !stat(location.path))
      return [
        toned('info', [
          'No personal guidance profile. Run ',
          ...scopedStep(context, 'atlas init'),
          '.',
        ]),
      ]

    const manifest = readManifest(context, location)
    const lock = readLock(context)
    let checked: Promise<void> | undefined

    const resolved = await resolveSelections(context, manifest, lock, {
      beforeRemote: () =>
        (checked ??= checkGuidanceEdits(context, manifest, {
          lock,
          folder: undefined,
          changesPins: false,
        })),
    })

    const plan = writePlan(context, location, manifest, resolved, {
      listFiles: true,
      skillPaths: skillPaths(),
    })

    plan.apply(context.beforeGuidanceRename)

    return [
      toned('success', [
        mark('verb', 'Synced'),
        ' guidance from pinned packs.',
      ]),
      ...fileResultLines(plan.files),
      ...plan.messages,
    ]
  })
}
