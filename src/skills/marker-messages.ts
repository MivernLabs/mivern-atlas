import { basename, dirname, join } from 'node:path'
import { portablePath, stat } from '../files/index.ts'
import { scopedCommand, scopedCommandWith } from '../output/index.ts'
import { marker } from './resources.ts'

type NonFileKind = 'folder' | 'link' | 'entry'

function nonFileKind(entry: ReturnType<typeof stat>): NonFileKind | undefined {
  if (!entry || entry.isFile()) return undefined
  if (entry.isDirectory()) return 'folder'
  if (entry.isSymbolicLink()) return 'link'

  return 'entry'
}

export function nonFileMarkerMessage(
  target: string,
  entry: ReturnType<typeof stat>,
): string | undefined {
  const kind = nonFileKind(entry)

  if (kind) return describeNonFileMarker(target, kind)
}

function describeNonFileMarker(target: string, kind: NonFileKind): string {
  const subject = `The skill copy marker at ${portablePath(join(target, marker))}`

  if (kind === 'folder') return `${subject} is a directory.`
  if (kind === 'link') return `${subject} is a symlink.`

  return `${subject} is not a regular file.`
}

// The message already names an action and the command to run after it.
export class SkillMarkerStop extends Error {}

export class EditedMarkerUpdateStop extends Error {
  readonly markerPath: string

  constructor(options: Parameters<typeof editedMarkerMessage>[0]) {
    super(editedMarkerMessage({ ...options, step: 'update' }))
    this.markerPath = join(options.target, marker)
  }
}

export const foreignMarkerReason = 'its marker names a different skill source'

export function foreignMarkerStop(
  target: string,
  flags: string | undefined,
  rerunAdd?: boolean,
): SkillMarkerStop {
  return new SkillMarkerStop(
    `"${portablePath(target)}" belongs to a different skill source. ${moveCopyAside(target, flags, rerunAdd)}`,
  )
}

function moveCopyAside(
  target: string,
  flags: string | undefined,
  rerunAdd?: boolean,
): string {
  const command = rerunAdd
    ? scopedCommandWith('atlas skill add', flags, [
        'the same source and skill options',
      ])
    : scopedCommand('atlas sync', flags)

  return `Move the copy at ${portablePath(target)} aside, then run ${command}.`
}

export function editedMarkerNotice(markerPath: string, dryRun = false): string {
  return `The ${basename(markerPath)} file of the skill copy at ${portablePath(dirname(markerPath))} differs from the file Atlas writes for this copy. Atlas ${dryRun ? 'would keep' : 'keeps'} the copy.`
}

export function editedMarkerMessage(options: {
  target: string
  flags: string | undefined
  existing?: string | undefined
  dryRun?: boolean
  step?: 'current' | 'update' | 'blocked'
  rerunAdd?: boolean | undefined
}): string {
  const {
    target,
    flags,
    existing = target,
    dryRun,
    step = 'current',
    rerunAdd,
  } = options

  const kind = nonFileKind(stat(join(existing, marker)))
  const sync = scopedCommand('atlas sync', flags)

  if (!kind)
    return `${editedMarkerNotice(join(target, marker), dryRun)} Restore the file, or delete the copy and run ${sync} to install it again.`

  const nonFile = describeNonFileMarker(target, kind)

  if (step === 'blocked')
    return `${nonFile} ${moveCopyAside(target, flags, rerunAdd)}`

  const reinstall = `the copy at ${portablePath(target)} and run ${sync} to install it again.`

  if (step === 'update') {
    const add = scopedCommandWith('atlas skill add', flags, [
      'the same source and skill options',
    ])

    return `${nonFile} Delete ${reinstall}${rerunAdd ? ` Then rerun ${add} to finish the update.` : ''}`
  }

  const path = portablePath(join(target, marker))

  return `${nonFile} Delete the ${kind} at ${path} and run ${sync}, which writes the marker again. Or delete ${reinstall}`
}
