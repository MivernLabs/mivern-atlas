import { inside, portablePath, tryPhysicalPath } from '../files/index.ts'
import {
  mark,
  scopedCommandParts,
  scopedCommandWithParts,
  type OutputPart,
} from '../output/index.ts'
import { afterRecordStop } from './sync-advice.ts'
import {
  type SourceFolders,
  deleteBreaksRegion,
  deleteBreaksSource,
  namedSkills,
  sourceHoldText,
} from './source-holders.ts'

export type UnpinnedSource = {
  name: string
  unresolved?: true
  // The stale pin and the selection name different source locations.
  differentSource?: boolean
  // This copy holds only the older pinned source.
  olderOnly?: boolean
}

// Find every selected skill without a matching pin that may use the copy.
export function unpinnedSourceAt(
  place: string,
  sources: SourceFolders,
): UnpinnedSource[] {
  if (sources.regions.size === 0) return []

  const found: UnpinnedSource[] = []

  for (const [name, region] of sources.regions) {
    const { folder, exact, unresolved, older } = region
    const selected = deleteBreaksRegion(place, region)

    const holdsOlder =
      older !== undefined && deleteBreaksSource(place, older) !== undefined

    if (selected || holdsOlder) {
      const source = tryPhysicalPath(folder) ?? folder

      const pinned =
        older === undefined ? undefined : (tryPhysicalPath(older) ?? older)

      const differentSource =
        pinned !== undefined &&
        (exact ? source !== pinned : !inside(source, pinned))

      found.push({ name, unresolved, differentSource, olderOnly: !selected })
    }
  }

  return found
}

function skillNames(sources: readonly UnpinnedSource[]): string[] {
  return sources.map(({ name }) => name)
}

export type StagedSource = {
  previous: string
  destination: string
  destinationPresent?: boolean
  complete?: boolean
}

// Name both paths so the user can restore a staged source before running Atlas.
export function stagedSourceRestore(
  { previous, destination, destinationPresent, complete }: StagedSource,
  syncStops: boolean,
): OutputPart[] {
  const backup = mark('path', portablePath(previous))
  const original = mark('path', portablePath(destination))

  const prefix = [
    'An interrupted removal moved the source-holding folder to "',
    backup,
    complete ? '". ' : '" and may have deleted part of it. ',
    ...(syncStops ? afterRecordStop() : []),
  ]

  if (destinationPresent) {
    return [
      ...prefix,
      syncStops ? 'restore' : 'Restore',
      ' any missing files at "',
      original,
      '". Then move the previous folder at "',
      backup,
      '" out of the staging folder. ',
    ]
  }

  return [
    ...prefix,
    syncStops ? 'move' : 'Move',
    ' the previous folder back to "',
    original,
    complete ? '". ' : '" and restore any missing files. ',
  ]
}

// Give the recovery steps for all affected skills before asking the user to
// run sync. In blocked retirement rows, distinguish the old copy from the
// target folder the user must move aside.
export function unpinnedSourceAdvice(
  sources: readonly UnpinnedSource[],
  flags: string | undefined,
  options: {
    syncStops?: boolean
    oldCopy?: boolean
    removal?: StagedSource
  } = {},
): OutputPart[] {
  const { syncStops, oldCopy, removal } = options
  const unresolved = sources.filter((source) => source.unresolved)
  const different = sources.filter((source) => source.differentSource)
  const restore = sources.filter((source) => !source.differentSource)

  const steps: OutputPart[] = []

  if (removal) {
    steps.push(...stagedSourceRestore(removal, syncStops === true))
  } else {
    steps.push(
      unresolved.length === sources.length && !oldCopy
        ? 'Leave possible source folders in place. '
        : `${sourceHoldText(skillNames(sources), { uncertain: true, oldCopy })} `,
      ...(syncStops ? afterRecordStop() : []),
    )
  }

  if (unresolved.length > 0) {
    const catalog =
      unresolved.length === 1 ? 'catalog source' : 'catalog sources'

    const selected = unresolved.length === 1 ? 'skill' : 'skills'

    steps.push(
      syncStops ? 'check' : 'Check',
      ` the ${catalog} for the selected ${selected} ${namedSkills(skillNames(unresolved))} in atlas.json and fix ${unresolved.length === 1 ? 'its' : 'their'} configuration. `,
    )
  }

  let lower =
    syncStops === true && removal === undefined && unresolved.length === 0

  if (restore.length > 0) {
    if (restore.length > 1 || different.length > 0) {
      const names =
        different.length > 0 ? namedSkills(skillNames(restore)) : 'each skill'

      steps.push(lower ? 'for ' : 'For ', names, ', rerun ')
    } else {
      steps.push(lower ? 'rerun ' : 'Rerun ')
    }

    steps.push(
      ...scopedCommandWithParts('atlas skill add', flags, [
        'the same source',
        'hosts',
      ]),
      restore.length === 1 ? ' to restore its pin' : ' to restore the pins',
    )

    if (different.length === 0) {
      return [
        ...steps,
        ', then run ',
        ...scopedCommandParts('atlas sync', flags),
        '.',
      ]
    }

    steps.push('. ')
    lower = false
  }

  if (different.length > 1 || restore.length > 0) {
    steps.push(
      lower ? 'for ' : 'For ',
      namedSkills(skillNames(different)),
      ', rerun ',
    )
  } else {
    steps.push(lower ? 'rerun ' : 'Rerun ')
  }

  steps.push(
    ...scopedCommandWithParts('atlas skill add', flags, [
      different.length === 1 ? 'its pinned source' : 'each pinned source',
      'hosts',
    ]),
    '. Then run ',
  )

  for (const [index, { name }] of different.entries()) {
    if (index > 0) steps.push(index === different.length - 1 ? ' and ' : ', ')

    steps.push(...scopedCommandParts(`atlas skill remove ${name}`, flags))
  }

  return [
    ...steps,
    ' and ',
    ...scopedCommandWithParts('atlas skill add', flags, [
      different.length === 1 ? 'the selected source' : 'each selected source',
      'hosts',
    ]),
    ', then run ',
    ...scopedCommandParts('atlas sync', flags),
    '. Run sync only after the final add.',
  ]
}
