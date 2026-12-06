import { dirname } from 'node:path'
import {
  fileIdentity,
  pathLinkStatus,
  stat,
  type PathValue,
} from '../files/index.ts'
import { type OutputPart } from '../output/index.ts'
import {
  deleteAdvice,
  heldSource,
  unprovenCopy,
  unprovenReasons,
} from './kept-copy.ts'
import { recordRoute } from './routes.ts'
import {
  knownSourceHoldText,
  sourceHoldText,
  type SourceFolders,
} from './source-holders.ts'
import { type InstallPath, type SkillScope } from './state/index.ts'

export type InstalledCopy = {
  requested: string
  installs: readonly InstallPath[] | undefined
  sources: SourceFolders
  loadedSources: SourceFolders | undefined
  locked: string | undefined
  flags: string | undefined
}

export function copyRecovery(options: {
  root: PathValue
  scope: SkillScope
  folder: string
  copy: InstalledCopy
  pinned: string
  restore: string
}): (string | OutputPart[])[] {
  const { root, scope, folder, copy, pinned, restore } = options
  const { requested, installs, sources, loadedSources, locked } = copy

  const kept = (reason: string) => [
    `Atlas prints no delete command because ${reason}.`,
    restore,
  ]

  const parent = pathLinkStatus(dirname(requested))

  if (parent === 'linked')
    return kept("a parent of the copy's folder is a link")
  if (parent === 'unreadable')
    return kept("it could not check the copy's parent path")
  if (!stat(requested)?.isDirectory() || !stat(folder)?.isDirectory())
    return kept('the copy path does not name a real folder')

  const route = recordRoute(root, { requested, destination: folder })

  const record = installs?.find(
    (entry) =>
      entry.requested === route.requested &&
      entry.destination === route.destination,
  )

  const unproven = unprovenCopy(record, fileIdentity(folder))

  if (unproven !== undefined) return kept(unprovenReasons[unproven])
  if (locked !== pinned)
    return kept("the copy's recorded hash does not match the current lock")

  const held =
    heldSource(folder, undefined, sources) ??
    (loadedSources && heldSource(folder, undefined, loadedSources))

  if (held?.kind === 'selected')
    return [knownSourceHoldText(held.match), restore]

  if (held?.kind === 'unpinned') {
    return [
      sourceHoldText(
        held.sources.map(({ name }) => name),
        { uncertain: true },
      ),
      restore,
    ]
  }

  return [
    [
      'After you delete the copy, sync reinstalls it from the lock.',
      ...deleteAdvice(root, scope, folder, {
        name: 'the copy',
        Name: 'The copy',
        folder: 'the copy',
      }),
    ],
  ]
}
