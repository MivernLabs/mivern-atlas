import { mark, toned } from '../output/index.ts'
import { selectPack, type Selection, type Pin } from '../manifest/index.ts'
import { type ProjectContext } from './context.ts'
import { withUpgradeLock } from './write-lock.ts'
import { manifestLocation, manifestForWrite } from './manifest-file.ts'
import { readLock } from './lockfile.ts'
import { sourceRoot } from './sources.ts'
import { lockedPackNames, resolveSelections } from './selection.ts'
import { write } from './write-plan.ts'
import { type ProjectReport } from './report.ts'
import { type PackUpdate, packUpdateLines } from './pack-update-lines.ts'

export function updatePacks(context: ProjectContext): Promise<ProjectReport> {
  return withUpgradeLock(context, async () => {
    const location = manifestLocation(context)
    const manifest = manifestForWrite(context, location)

    const lock = readLock(context)
    const previous = await resolveSelections(context, manifest, lock)
    const knownPacks = lockedPackNames(lock)

    const checking =
      Object.keys(previous.packs).length +
      Object.values(previous.scopes ?? {}).reduce(
        (count, { packs }) => count + Object.keys(packs).length,
        0,
      )

    const updates: PackUpdate[] = []
    let changed = 0

    const updatePacks = async (
      packs: Record<string, Selection>,
      folder?: string,
    ) => {
      const releases: [string, Selection][] = []

      for (const [name, selected] of Object.entries(packs)) {
        const next = await selectPack(
          sourceRoot(context, manifest),
          manifest.sources,
          name,
          undefined,
          { knownPacks, checking, onProgress: context.onProgress },
        )

        const same = selected.pack.version === next.pack.version

        if (!same) changed += 1

        updates.push({
          before: selected.pack,
          after: same ? selected.pack : next.pack,
          folder,
        })

        releases.push([name, same ? selected : next])
      }

      return Object.fromEntries(releases)
    }

    const packPins = (packs: Record<string, Selection>): Record<string, Pin> =>
      Object.fromEntries(
        Object.entries(packs).map(([name, { pin }]) => [name, pin]),
      )

    const packs = await updatePacks(previous.packs)
    const scoped = []

    for (const [folder, group] of Object.entries(previous.scopes ?? {})) {
      scoped.push([folder, await updatePacks(group.packs, folder)] as const)
    }

    const scopes =
      manifest.scopes === undefined
        ? undefined
        : Object.fromEntries(
            scoped.map(([folder, packs]) => [
              folder,
              { packs: packPins(packs) },
            ]),
          )

    const resolved = {
      packs,
      scopes: Object.fromEntries(
        scoped.map(([folder, packs]) => [folder, { packs }]),
      ),
    }

    const next = {
      ...manifest,
      packs: packPins(packs),
      ...(scopes === undefined ? {} : { scopes }),
    }

    const { messages, counts } = write(
      context,
      location,
      next,
      resolved,
      changed > 0,
    )

    const status =
      changed > 0
        ? [
            toned('success', [
              mark('verb', 'Updated'),
              ` ${changed} pack ${changed === 1 ? 'pin' : 'pins'} and synced guidance.`,
            ]),
            ...packUpdateLines(updates),
          ]
        : [
            toned(
              'info',
              'Selected packs are current in the configured sources.',
            ),
          ]

    return { counts, lines: [...status, ...messages] }
  })
}
