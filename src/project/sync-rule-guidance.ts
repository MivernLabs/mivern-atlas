import { withGithubSignal } from '../github/index.ts'
import { mark, toned, type OutputLine } from '../output/index.ts'
import { type ProjectContext } from './context.ts'
import { readLock } from './lockfile.ts'
import { manifestLocation, readManifest } from './manifest-file.ts'
import { checkGuidanceEdits } from './plan-guidance-writes.ts'
import { fileResultLines } from './report.ts'
import { resolveSelections } from './selection.ts'
import { withUpgradeLock } from './write-lock.ts'
import { writePlan } from './write-plan.ts'

export function syncRuleGuidance(
  context: ProjectContext,
  signal: AbortSignal,
): Promise<OutputLine[]> {
  signal.throwIfAborted()

  return withUpgradeLock(context, async (skillPaths) => {
    const location = manifestLocation(context)
    const manifest = readManifest(context, location)
    const lock = readLock(context)
    let checked: Promise<void> | undefined

    const resolved = await withGithubSignal(signal, () =>
      resolveSelections(context, manifest, lock, {
        beforeRemote: () =>
          (checked ??= checkGuidanceEdits(context, manifest, {
            lock,
            folder: undefined,
            changesPins: false,
          })),
      }),
    )

    signal.throwIfAborted()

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
