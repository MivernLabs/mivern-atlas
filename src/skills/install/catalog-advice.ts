import { portablePath, type PathValue } from '../../files/index.ts'
import {
  scopedCommandParts,
  scopedCommandWithParts,
  type CommandScope,
  type OutputPart,
} from '../../output/index.ts'
import { scanSkillJournals } from '../journal-diagnostics.ts'
import { selectedSources } from '../kept-copy.ts'
import { selectedReaders } from '../readers.ts'
import { afterRecordStop } from '../sync-advice.ts'
import { type SkillHost, type State } from '../state/index.ts'
import { containsSourceFolder, findStagedSource } from '../staged-source.ts'
import {
  stagedSourceRestore,
  unpinnedSourceAdvice,
  unpinnedSourceAt,
} from '../unpinned-sources.ts'

export function stagedCatalogAdvice(options: {
  folder: string
  root: PathValue
  command: CommandScope
  state: State
  machineHosts: SkillHost[] | undefined
  profile: boolean
}): OutputPart[] | undefined {
  const { folder, root, command, state, machineHosts, profile } = options

  const sources = selectedSources(
    root,
    command.scope === 'user',
    state.pins,
    state.selections,
  )

  sources.add(folder)

  const { recoveries, blockedRestores, syncStops } = scanSkillJournals({
    root,
    command,
    label: portablePath,
    state,
    readers: selectedReaders({
      root,
      scope: command.scope,
      state,
      active: machineHosts,
      profile,
    }),
    loading: sources,
  })

  for (const [destination, error] of blockedRestores) {
    if (containsSourceFolder(destination, folder)) throw error
  }

  const removal = findStagedSource(folder, recoveries)

  if (removal === undefined) return undefined

  const after = syncStops ? afterRecordStop() : []

  const unpinned = unpinnedSourceAt(removal.destination, sources).filter(
    (source) => !source.unresolved,
  )

  if (unpinned.length > 0) {
    return unpinnedSourceAdvice(unpinned, command.flags, { removal, after })
  }

  return [
    ...stagedSourceRestore(removal, after),
    'Rerun ',
    ...scopedCommandWithParts('atlas skill add', command.flags, [
      'the same source',
      'hosts',
    ]),
    '. Then run ',
    ...scopedCommandParts('atlas sync', command.flags),
    '.',
  ]
}
